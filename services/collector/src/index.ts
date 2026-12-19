import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import {
  PgRateBudget,
  SourceStatsRecorder,
  applyRetention,
  claimTask,
  completeTask,
  createSql,
  failTask,
  heartbeat,
  migrate,
  queueStats,
  rollupHourly,
  seedDataSources,
} from '@chosview/database';
import { PlatformError, TwitchAdapter, createAdapters, platformBudgets } from '@chosview/platform-adapters';
import { EngineClient, runSessionAnalysis } from './analysis.ts';
import { ChatManager } from './chat.ts';
import { loadEnv } from './env.ts';
import { startHealthServer } from './health.ts';
import { log } from './log.ts';
import { closeOrphanSessions, deliverAlerts } from './maintenance.ts';
import { PlatformPoller } from './poller.ts';
import { Scheduler } from './scheduler.ts';
import { syncSubscriptions } from './subscriptions.ts';

// ---------------------------------------------------------------- composition root

const env = loadEnv();
const sql = createSql(env.DATABASE_URL, { max: 8 });
const worker = `${hostname()}-${process.pid}-${randomBytes(3).toString('hex')}`;
const startedAt = new Date();
const stats = new SourceStatsRecorder(sql);
const budgets = platformBudgets(process.env);
const budget = new PgRateBudget(
  sql,
  {
    twitch: { capacity: budgets.twitch.capacity, perMinute: budgets.twitch.perMinute },
    kick: { capacity: budgets.kick.capacity, perMinute: budgets.kick.perMinute },
  },
  (platform, retryAfterMs) =>
    new PlatformError(platform, 'rate_limited', 'Shared request budget exhausted', { retryAfterMs }),
);
const adapters = createAdapters(process.env, budget, (e) => stats.record(e));
const engine = new EngineClient(env.FORENSIC_ENGINE_URL, env.FORENSIC_ENGINE_TOKEN);
const chat = new ChatManager(sql, env, adapters);
const pollers = [adapters.twitch, adapters.kick].map(
  (a) =>
    new PlatformPoller(sql, a, worker, (channelId, sessionId) => chat.sessionEnded(channelId, sessionId)),
);
const scheduler = new Scheduler();
const twitch =
  adapters.twitch instanceof TwitchAdapter && adapters.twitch.isConfigured() ? adapters.twitch : null;

const snapshot = () => ({
  worker,
  startedAt,
  simulated: adapters.simulated,
  loops: scheduler.state,
  pollers: Object.fromEntries(pollers.map((p) => [p.platform, p.stats])),
  chat: chat.state,
});

// ---------------------------------------------------------------- loops

/** Keep draining while there are due jobs; each tick is one batched API call per platform. */
async function pollLoop(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const n = (await Promise.all(pollers.map((p) => p.tick()))).reduce((a, b) => a + b, 0);
    if (n === 0) break;
  }
}

async function taskLoop(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    const task = await claimTask(sql, worker, ['analyze_session']);
    if (!task) return;
    try {
      const p = task.payload as { sessionId: string; provisional?: boolean };
      await runSessionAnalysis(sql, engine, p.sessionId, Boolean(p.provisional));
      await completeTask(sql, task.id);
    } catch (e) {
      await failTask(sql, task, (e as Error).message);
      log.warn('task failed', { kind: task.kind, attempts: task.attempts, error: (e as Error).message });
    }
  }
}

async function main(): Promise<void> {
  const m = await migrate(sql);
  await seedDataSources(sql);
  log.info('collector starting', {
    worker,
    migrationsApplied: m.applied.length,
    simulated: adapters.simulated,
    twitch: adapters.twitch.isConfigured(),
    kick: adapters.kick.isConfigured(),
  });
  const h = await engine.health();
  if (h.ok && h.algorithm_version)
    await engine
      .ensureRegistered(sql, h.algorithm_version)
      .catch((e) => log.warn('algorithm registration failed', { error: (e as Error).message }));
  else log.warn('forensic engine unreachable; analysis tasks will retry', { url: env.FORENSIC_ENGINE_URL });
  await twitch
    ?.validate()
    .catch((e) => log.warn('twitch token validation failed', { error: (e as Error).message }));
  await chat.start();
  startHealthServer(env.COLLECTOR_HEALTH_PORT, sql, snapshot);

  scheduler.every('poll', 5_000, pollLoop, 500);
  scheduler.every('tasks', 5_000, taskLoop, 2_000);
  scheduler.every('chat.sync', 30_000, () => chat.sync(), 3_000);
  scheduler.every('chat.flush', 15_000, () => chat.flush(), 15_000);
  scheduler.every('alerts', 10_000, () => deliverAlerts(sql, env.ALERT_WEBHOOK_URL), 10_000);
  scheduler.every('subscriptions', 300_000, () => syncSubscriptions(sql, adapters, env), 20_000);
  scheduler.every('sessions.orphans', 300_000, () => closeOrphanSessions(sql), 60_000);
  scheduler.every('rollup', 600_000, () => rollupHourly(sql), 30_000);
  scheduler.every(
    'retention',
    6 * 3600_000,
    () => applyRetention(sql, env.CHOSVIEW_ARCHIVE_DIR || null),
    120_000,
  );
  // Twitch policy: validate app tokens hourly.
  if (twitch) scheduler.every('twitch.validate', 3600_000, () => twitch.validate(), 3600_000);
  scheduler.every('heartbeat', 30_000, async () =>
    heartbeat(sql, 'collector', worker, startedAt, {
      ...snapshot(),
      queue: await queueStats(sql),
      engine: await engine.health(),
    }),
  );
}

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info('shutting down', { signal });
  await scheduler.stop();
  chat.stop();
  await stats.flush().catch(() => undefined);
  stats.stop();
  await sql.end({ timeout: 5 });
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (e) =>
  log.error('unhandled rejection', { error: (e as Error)?.message ?? String(e) }),
);

main().catch((e) => {
  log.error('fatal startup error', { error: (e as Error).message });
  process.exit(1);
});
