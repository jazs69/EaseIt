/**
 * The night audit's dry run (NA-08): every step's intended effect, with no
 * writes.
 *
 * ===========================================================================
 * The same selections the runner makes, step by step, evaluated in ONE
 * read-only transaction (the caller sets `SET TRANSACTION READ ONLY`, so a
 * write anywhere below is an error, not a risk). Prices and the snapshot's
 * figures come from `night-audit.figures`, the code the runner uses, so the
 * forecast cannot drift from what a run would post.
 *
 * Later steps are projected from earlier ones, as the run would see them:
 * tonight's no-shows end their stays (step 5 then looks at their folios) and
 * release their rooms (step 6 counts fewer sold); tonight's charges add to
 * the day's revenue. A step that would stop the run is reported as the stop,
 * and the steps after it are still shown, marked as not reached.
 *
 * It is a forecast at one instant: a check-in, a payment or a booking after
 * it changes what the run will do. The run re-reads everything under its own
 * locks and does not consult this.
 * ===========================================================================
 */

import { addDays, NIGHT_AUDIT_STEPS, ReservationStatus, type BusinessDate } from '@repo/types';
import { Prisma } from '@repo/database';

import { consumesInventory } from '../reservations/reservation.state.js';
import { dayFigures, nightCharge, readDayTotals, type DayFigures } from './night-audit.figures.js';
import { ENDED, iso, toDate, UNARRIVED } from './night-audit.runner.js';

type Tx = Prisma.TransactionClient;

const DAY_MS = 86_400_000;

export interface PlannedStep {
  step: number;
  name: string;
  label: string;
  /** DONE: an earlier, interrupted run already committed it; it is skipped. */
  status: 'WOULD_RUN' | 'WOULD_STOP' | 'NOT_REACHED' | 'DONE';
  effect: Record<string, unknown>;
}

export interface NightAuditPlan {
  propertyId: string;
  businessDate: BusinessDate;
  /** The property's business date now; a run only ever closes this one. */
  currentBusinessDate: BusinessDate;
  existingRun: { status: string; completedSteps: number[] } | null;
  /** True when a run for this date already completed: running it again is a no-op. */
  alreadyCompleted: boolean;
  /** The step the run would stop at, or null when it would complete. */
  stopsAt: number | null;
  steps: PlannedStep[];
}

const nightsBetween = (from: Date, to: Date) =>
  Math.max(0, Math.round((to.getTime() - from.getTime()) / DAY_MS));

export async function planNightAudit(
  tx: Tx,
  propertyId: string,
  businessDate: BusinessDate,
): Promise<NightAuditPlan> {
  const night = toDate(businessDate);

  const property = await tx.property.findFirst({
    where: { id: propertyId },
    select: { businessDate: true },
  });
  if (property === null) throw new Error('The property does not exist.');
  const currentBusinessDate = iso(property.businessDate);

  const run = await tx.nightAuditRun.findUnique({
    where: { night_audit_run_one_per_business_date: { propertyId, businessDate: night } },
    select: { status: true, steps: { where: { status: 'COMPLETED' }, select: { step: true } } },
  });
  const completedSteps = new Set(run?.steps.map((s) => s.step) ?? []);
  const existingRun =
    run === null
      ? null
      : { status: run.status, completedSteps: [...completedSteps].sort((a, b) => a - b) };

  const effects = new Map<number, { stop: boolean; effect: Record<string, unknown> }>();

  /* 1. Preconditions ------------------------------------------------------ */
  const inHouse = await tx.reservation.findMany({
    where: { propertyId, status: ReservationStatus.CHECKED_IN },
    select: {
      id: true,
      confirmationCode: true,
      arrivalDate: true,
      departureDate: true,
      totalAmountMinor: true,
      taxAmountMinor: true,
      rooms: { select: { roomId: true } },
    },
    orderBy: { arrivalDate: 'asc' },
  });
  const unassigned = inHouse
    .filter((stay) => stay.rooms.length === 0 || stay.rooms.some((room) => room.roomId === null))
    .map((stay) => stay.confirmationCode);
  const stale = currentBusinessDate !== businessDate;
  effects.set(1, {
    stop: stale || unassigned.length > 0,
    effect: {
      businessDate,
      currentBusinessDate,
      inHouse: inHouse.length,
      ...(stale
        ? {
            blockedBy: `The property's business date is ${currentBusinessDate}, not ${businessDate}.`,
          }
        : {}),
      ...(unassigned.length > 0
        ? {
            blockedBy: `${String(unassigned.length)} in-house stay(s) have no room assigned.`,
            unassignedInHouse: unassigned,
          }
        : {}),
    },
  });

  /* 2. No-shows ----------------------------------------------------------- */
  const due = await tx.reservation.findMany({
    where: { propertyId, status: { in: [...UNARRIVED] }, arrivalDate: { lte: night } },
    select: {
      id: true,
      confirmationCode: true,
      status: true,
      rooms: { select: { arrivalDate: true, departureDate: true } },
    },
    orderBy: { arrivalDate: 'asc' },
  });
  let nightsReleased = 0;
  let roomsReleasedTonight = 0;
  const noShows = due.map((stay) => {
    // TENTATIVE and ON_HOLD hold a room without consuming one: nothing to release.
    const releases = consumesInventory(stay.status);
    const nights = releases
      ? stay.rooms.reduce(
          (sum, room) => sum + nightsBetween(room.arrivalDate, room.departureDate),
          0,
        )
      : 0;
    if (releases) {
      roomsReleasedTonight += stay.rooms.filter(
        (room) =>
          room.arrivalDate.getTime() <= night.getTime() &&
          room.departureDate.getTime() > night.getTime(),
      ).length;
    }
    nightsReleased += nights;
    return { bookingCode: stay.confirmationCode, status: stay.status, nightsReleased: nights };
  });
  effects.set(2, {
    stop: false,
    effect: { wouldRoll: noShows.length, nightsReleased, reservations: noShows },
  });

  /* 3. Room charges ------------------------------------------------------- */
  const charges: { bookingCode: string; roomMinor: number; taxMinor: number }[] = [];
  const alreadyPosted: string[] = [];
  const overstays: string[] = [];
  const closedFolios: string[] = [];
  for (const stay of inHouse) {
    if (stay.arrivalDate.getTime() > night.getTime()) continue;
    if (stay.departureDate.getTime() <= night.getTime()) {
      overstays.push(stay.confirmationCode);
      continue;
    }
    const folio = await tx.folio.findFirst({
      where: { propertyId, reservationId: stay.id },
      select: { id: true, status: true },
    });
    if (folio !== null && folio.status !== 'OPEN') {
      closedFolios.push(stay.confirmationCode);
      continue;
    }
    if (folio !== null) {
      const existing = await tx.folioLine.findFirst({
        where: {
          propertyId,
          folioId: folio.id,
          kind: 'ROOM_CHARGE',
          chargeDate: night,
          reversesLineId: null,
        },
        select: { id: true },
      });
      if (existing !== null) {
        alreadyPosted.push(stay.confirmationCode);
        continue;
      }
    }
    const priced = await tx.reservationNight.findFirst({
      where: { propertyId, reservationId: stay.id, stayDate: night },
      select: { rateMinor: true, taxMinor: true },
    });
    charges.push({ bookingCode: stay.confirmationCode, ...nightCharge(stay, priced) });
  }
  const postedRoomMinor = charges.reduce((sum, c) => sum + c.roomMinor, 0);
  const postedTaxMinor = charges.reduce((sum, c) => sum + c.taxMinor, 0);
  effects.set(3, {
    stop: closedFolios.length > 0,
    effect: {
      wouldPost: charges.length,
      alreadyPosted: alreadyPosted.length,
      postedRoomMinor,
      postedTaxMinor,
      charges,
      overstays,
      ...(closedFolios.length > 0
        ? {
            blockedBy: 'An in-house stay has a closed folio, so tonight cannot be charged to it.',
            closedFolios,
          }
        : {}),
    },
  });

  /* 4. Recurring charges -------------------------------------------------- */
  effects.set(4, {
    stop: false,
    effect: { wouldPost: 0, note: 'No recurring or scheduled charges exist in the product yet.' },
  });

  /* 5. Settle folios ------------------------------------------------------ */
  const rolled = due.map((stay) => stay.id);
  const open = await tx.folio.findMany({
    where: {
      propertyId,
      status: 'OPEN',
      OR: [{ reservation: { status: { in: [...ENDED] } } }, { reservationId: { in: rolled } }],
    },
    select: { id: true, reservation: { select: { confirmationCode: true } } },
  });
  let wouldClose = 0;
  const exceptions: { bookingCode: string; balanceMinor: number }[] = [];
  for (const folio of open) {
    const balanceMinor =
      (
        await tx.folioLine.aggregate({
          where: { propertyId, folioId: folio.id },
          _sum: { amountMinor: true },
        })
      )._sum.amountMinor ?? 0;
    if (balanceMinor === 0) wouldClose += 1;
    else exceptions.push({ bookingCode: folio.reservation.confirmationCode, balanceMinor });
  }
  effects.set(5, { stop: false, effect: { wouldClose, exceptions } });

  /* 6. Snapshot ----------------------------------------------------------- */
  const snapshot = await tx.dailySnapshot.findUnique({
    where: { daily_snapshot_one_per_business_date: { propertyId, businessDate: night } },
    select: { roomsSold: true, roomsAvailable: true, roomRevenueMinor: true, occupancyBp: true },
  });
  if (snapshot !== null) {
    effects.set(6, { stop: false, effect: { alreadySnapshotted: true, ...snapshot } });
  } else {
    const totals = await readDayTotals(tx, propertyId, night);
    const projected: DayFigures = dayFigures({
      ...totals,
      sold: Math.max(0, totals.sold - roomsReleasedTonight),
      roomRevenueMinor: totals.roomRevenueMinor + postedRoomMinor,
      taxMinor: totals.taxMinor + postedTaxMinor,
    });
    effects.set(6, { stop: false, effect: { projected: true, ...projected } });
  }

  /* 7. Business date ------------------------------------------------------ */
  effects.set(7, { stop: false, effect: { from: businessDate, to: addDays(businessDate, 1) } });

  /* 8. Emit --------------------------------------------------------------- */
  effects.set(8, { stop: false, effect: { outboxEvent: 'NIGHT_AUDIT_COMPLETED' } });

  /* The run's order: completed steps skipped, the first stop ends it. ---- */
  const alreadyCompleted = run?.status === 'COMPLETED';
  let stopsAt: number | null = null;
  const steps: PlannedStep[] = NIGHT_AUDIT_STEPS.map((definition) => {
    const planned = effects.get(definition.step) ?? { stop: false, effect: {} };
    let status: PlannedStep['status'];
    if (alreadyCompleted || completedSteps.has(definition.step)) status = 'DONE';
    else if (stopsAt !== null) status = 'NOT_REACHED';
    else if (planned.stop) {
      status = 'WOULD_STOP';
      stopsAt = definition.step;
    } else status = 'WOULD_RUN';
    return {
      step: definition.step,
      name: definition.name,
      label: definition.label,
      status,
      effect: planned.effect,
    };
  });

  return {
    propertyId,
    businessDate,
    currentBusinessDate,
    existingRun,
    alreadyCompleted,
    stopsAt,
    steps,
  };
}
