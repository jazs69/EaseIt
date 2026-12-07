/**
 * `pnpm queue:ui` -- Bull Board over the outbox queue (WK-13).
 *
 * ===========================================================================
 * A separate, tiny process: it is not part of the API and never runs in it,
 * so the dashboard cannot be reached through Caddy or the public API host.
 *
 *   - Binds 127.0.0.1 by default (QUEUE_UI_HOST). On the server, reach it
 *     through an SSH tunnel; deploy/README.md section 9 has the commands.
 *   - **Read-only.** PostgreSQL owns delivery and retries (`outbox_event`,
 *     attempts and leases); a job retried or removed from Redis behind its
 *     back would either be refused by the worker's claim check or vanish
 *     from the buffer the dispatcher re-publishes anyway. A dead job is
 *     re-driven from the outbox row, never from here.
 *   - Same REDIS_URL and OUTBOX_BULLMQ_PREFIX as the worker, resolved by the
 *     same function, so it shows the queue the worker actually drains.
 * ===========================================================================
 */

import './config/load-env.js';

import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { FastifyAdapter } from '@bull-board/fastify';
import { Queue } from 'bullmq';
import Fastify from 'fastify';

import { OUTBOX_QUEUE_NAME, redisConnectionFrom } from './modules/platform/outbox/outbox.queue.js';

/** The API's own defaults (config/env.ts), for a shell with nothing set. */
const defaults: Record<string, string> = { REDIS_URL: 'redis://localhost:6379' };

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

function env(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === '' ? undefined : value;
}

async function main(): Promise<void> {
  const host = env('QUEUE_UI_HOST') ?? '127.0.0.1';
  const port = Number(env('QUEUE_UI_PORT') ?? '3100');
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`QUEUE_UI_PORT must be a port number, got "${String(env('QUEUE_UI_PORT'))}".`);
  }
  // A wider bind is only for a container whose port is published to the
  // host's loopback (deploy/ops.sh queue-ui); say so rather than allow it
  // silently.
  if (!LOOPBACK.has(host) && env('QUEUE_UI_ALLOW_NON_LOOPBACK') !== 'true') {
    throw new Error(
      `queue:ui has no login, so it binds loopback only. QUEUE_UI_HOST=${host} needs ` +
        'QUEUE_UI_ALLOW_NON_LOOPBACK=true, and the port must not be reachable from the internet.',
    );
  }

  const { url, prefix } = redisConnectionFrom({ get: (key) => process.env[key] ?? defaults[key] });
  const queue = new Queue(OUTBOX_QUEUE_NAME, { connection: { url }, prefix });

  const serverAdapter = new FastifyAdapter();
  serverAdapter.setBasePath('/');
  createBullBoard({
    queues: [new BullMQAdapter(queue, { readOnlyMode: true })],
    serverAdapter,
    options: { uiConfig: { boardTitle: 'EaseIt outbox' } },
  });

  const app = Fastify({ logger: false });
  await app.register(serverAdapter.registerPlugin(), { prefix: '/' });
  await app.listen({ host, port });
  const shown = host.includes(':') ? `[${host}]` : host;
  // eslint-disable-next-line no-console -- a CLI announcing where it listens
  console.log(
    `[queue:ui] outbox queue (prefix "${prefix}") at http://${shown}:${String(port)}/ -- read-only`,
  );

  const stop = async () => {
    await app.close();
    await queue.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
}

main().catch((error: unknown) => {
  console.error(`[queue:ui] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
