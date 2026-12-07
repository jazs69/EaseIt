/**
 * `pnpm audit:dry-run -- --property=<slug> [--date=YYYY-MM-DD] [--json]` (NA-08)
 *
 * What tonight's night audit would do, step by step, without doing any of
 * it. The plan is read in one transaction marked READ ONLY, inside the
 * property's tenant scope, through the app's own tenant client: PostgreSQL
 * refuses any write, and row-level security confines every read to the one
 * property. Nothing is enqueued, locked or logged to the audit trail.
 *
 * --date defaults to the property's business date (the only date a run
 * closes); another date is reported as the stale run it would be.
 * Exit status: 0 the run would complete, 2 it would stop at a step, 1 error.
 * In production: `docker compose run --rm worker node dist/audit-dry-run.js --property=<slug>`.
 */

import './config/load-env.js';

import { createTenantClient, disconnectPrisma, prisma, runInPropertyScope } from '@repo/database';
import { businessDateSchema } from '@repo/types';

import { iso } from './modules/nightaudit/night-audit.runner.js';
import { planNightAudit, type NightAuditPlan } from './modules/nightaudit/night-audit.plan.js';

function parseArgs(argv: string[]): { slug: string; date: string | null; json: boolean } {
  let slug: string | null = null;
  let date: string | null = null;
  let json = false;
  for (const arg of argv) {
    if (arg === '--') continue; // pnpm may pass its separator through
    if (arg === '--json') json = true;
    else if (arg.startsWith('--property=')) slug = arg.slice('--property='.length);
    else if (arg.startsWith('--date=')) date = arg.slice('--date='.length);
    else throw new Error(`Unknown argument "${arg}".`);
  }
  if (slug === null || slug === '') throw new Error('--property=<slug> is required.');
  return { slug, date, json };
}

const money = (minor: number, currency: string) => `${currency} ${(minor / 100).toFixed(2)}`;

function print(plan: NightAuditPlan, name: string, currency: string): void {
  const out: string[] = [];
  out.push(
    `Night audit DRY RUN -- ${name}, business date ${plan.businessDate} (nothing is written)`,
  );
  if (plan.alreadyCompleted)
    out.push('A run for this date already completed: running it again is a no-op.');
  else if (plan.existingRun !== null) {
    out.push(
      `An earlier run is ${plan.existingRun.status}; it would resume after step(s) ${plan.existingRun.completedSteps.join(', ') || 'none'}.`,
    );
  }
  for (const step of plan.steps) {
    out.push('');
    out.push(`${String(step.step)}. ${step.label}  [${step.status.replace('_', ' ')}]`);
    const e = step.effect;
    switch (step.step) {
      case 1:
        out.push(`   ${String(e['inHouse'])} stay(s) in house.`);
        break;
      case 2: {
        const list = e['reservations'] as {
          bookingCode: string;
          status: string;
          nightsReleased: number;
        }[];
        out.push(
          `   ${String(list.length)} no-show(s), releasing ${String(e['nightsReleased'])} room-night(s).`,
        );
        for (const r of list)
          out.push(
            `     ${r.bookingCode} (${r.status}) -> NO_SHOW, ${String(r.nightsReleased)} night(s)`,
          );
        break;
      }
      case 3: {
        const list = e['charges'] as { bookingCode: string; roomMinor: number; taxMinor: number }[];
        out.push(
          `   ${String(list.length)} night(s) to post: room ${money(e['postedRoomMinor'] as number, currency)}, tax ${money(e['postedTaxMinor'] as number, currency)}; ${String(e['alreadyPosted'])} already posted.`,
        );
        for (const c of list)
          out.push(
            `     ${c.bookingCode}: ${money(c.roomMinor, currency)} + tax ${money(c.taxMinor, currency)}`,
          );
        const overstays = e['overstays'] as string[];
        if (overstays.length > 0)
          out.push(`   Overstays (reported, not charged): ${overstays.join(', ')}`);
        break;
      }
      case 4:
        out.push(`   ${String(e['note'])}`);
        break;
      case 5: {
        const exceptions = e['exceptions'] as { bookingCode: string; balanceMinor: number }[];
        out.push(
          `   ${String(e['wouldClose'])} folio(s) would close at zero; ${String(exceptions.length)} exception(s).`,
        );
        for (const x of exceptions)
          out.push(`     ${x.bookingCode}: balance ${money(x.balanceMinor, currency)}`);
        break;
      }
      case 6:
        if (e['alreadySnapshotted'] === true)
          out.push('   Already snapshotted; it is never rewritten.');
        else {
          out.push(
            `   Projected: ${String(e['roomsSold'])}/${String(e['roomsAvailable'])} rooms sold (${((e['occupancyBp'] as number) / 100).toFixed(2)}%), ` +
              `room revenue ${money(e['roomRevenueMinor'] as number, currency)}, ADR ${money(e['adrMinor'] as number, currency)}, RevPAR ${money(e['revparMinor'] as number, currency)}.`,
          );
        }
        break;
      case 7:
        out.push(`   ${String(e['from'])} -> ${String(e['to'])}`);
        break;
      case 8:
        out.push(`   Enqueue ${String(e['outboxEvent'])} through the outbox.`);
        break;
    }
    if (typeof e['blockedBy'] === 'string') out.push(`   STOPS HERE: ${e['blockedBy']}`);
  }
  out.push('');
  out.push(
    plan.alreadyCompleted
      ? 'Result: nothing to do.'
      : plan.stopsAt === null
        ? 'Result: the run would complete.'
        : `Result: the run would stop at step ${String(plan.stopsAt)}.`,
  );
  // eslint-disable-next-line no-console -- the report is this command's output
  console.log(out.join('\n'));
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  // Property is portfolio-global, so finding it by slug needs no bypass.
  const property = await prisma.property.findFirst({
    where: { slug: args.slug },
    select: { id: true, name: true, currency: true, businessDate: true },
  });
  if (property === null) throw new Error(`No property has the slug "${args.slug}".`);
  const parsed = businessDateSchema.safeParse(args.date ?? iso(property.businessDate));
  if (!parsed.success)
    throw new Error(`--date must be a calendar date YYYY-MM-DD, got "${String(args.date)}".`);
  const date = parsed.data;

  const client = createTenantClient(prisma);
  const plan = await runInPropertyScope(property.id, () =>
    client.$transaction(
      async (tx) => {
        // From here PostgreSQL refuses every INSERT, UPDATE, DELETE and lock.
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return planNightAudit(tx, property.id, date);
      },
      { timeout: 30_000 },
    ),
  );

  if (args.json) {
    // eslint-disable-next-line no-console -- the report is this command's output
    console.log(JSON.stringify(plan, null, 2));
  } else {
    print(plan, property.name, property.currency);
  }
  if (plan.alreadyCompleted || plan.stopsAt === null) return 0;
  return 2;
}

main()
  .then(async (code) => {
    await disconnectPrisma();
    process.exit(code);
  })
  .catch(async (error: unknown) => {
    console.error(`[audit:dry-run] ${error instanceof Error ? error.message : String(error)}`);
    await disconnectPrisma().catch(() => undefined);
    process.exit(1);
  });
