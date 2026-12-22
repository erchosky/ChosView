/**
 * Fills the demo with past SIMULATED sessions so charts, history and forensics have data from minute one.
 * It runs the real collector poller with the simulator's clock moved back in time. Only for a database
 * whose name contains "sim" or "test", and with the collector stopped (each channel allows one live session).
 *
 * Usage: pnpm dev -- --sim --history
 *        DATABASE_URL=…/chosview_sim node --import tsx scripts/seed-history.ts [hours=48]
 */
import {
  addToWatchlist,
  createSql,
  ensureMonitoringJob,
  migrate,
  seedDataSources,
  upsertChannel,
} from '@chosview/database';
import { SimulatedAdapter } from '@chosview/platform-adapters';
import { PlatformPoller } from '../services/collector/src/poller.ts';

const url = process.env.DATABASE_URL;
if (!url || !/sim|test/.test(new URL(url).pathname)) {
  console.error('Refusing: DATABASE_URL must point to a database whose name contains "sim" or "test".');
  process.exit(1);
}
const hours = Number(process.argv[2] ?? 48);
if (!Number.isFinite(hours) || hours < 1 || hours > 24 * 30) {
  console.error('hours must be between 1 and 720');
  process.exit(1);
}

const sql = createSql(url, { max: 4 });
await migrate(sql);
await seedDataSources(sql);

const end = Math.floor(Date.now() / 60_000) * 60_000;
let clock = end - hours * 3_600_000;
const pollers: PlatformPoller[] = [];
for (const platform of ['twitch', 'kick'] as const) {
  const adapter = new SimulatedAdapter(platform, () => clock);
  const logins = SimulatedAdapter.channelsFor(platform).map((c) => c.login);
  for (const profile of await adapter.getChannelsByLogin(logins)) {
    const channel = await upsertChannel(sql, profile);
    await ensureMonitoringJob(sql, channel.id, { requestedBy: 'admin', chat: true, liveIntervalS: 60 });
    await addToWatchlist(sql, channel.id);
  }
  pollers.push(new PlatformPoller(sql, adapter, 'seed-history', () => undefined));
}

for (; clock < end; clock += 60_000) {
  await sql`UPDATE monitoring_jobs SET next_run_at = now() - interval '1 second', locked_until = NULL`;
  for (const poller of pollers) await poller.tick();
}
const [row] = await sql<{ samples: string; sessions: string }[]>`
  SELECT (SELECT count(*) FROM audience_samples) AS samples, (SELECT count(*) FROM stream_sessions) AS sessions`;
console.log(`simulated history: ${row?.sessions} sessions, ${row?.samples} samples over ${hours} h`);
await sql.end();
