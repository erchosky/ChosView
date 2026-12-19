/**
 * Registers the SIMULATED channels for monitoring. Only for tests/demos with
 * CHOSVIEW_SIMULATED_PLATFORMS=true and a database dedicated to simulation (e.g. chosview_sim).
 */
import { addToWatchlist, createSql, ensureMonitoringJob, upsertChannel } from '@chosview/database';
import { SimulatedAdapter } from '@chosview/platform-adapters';

const url = process.env.DATABASE_URL;
if (!url || !/sim|test/.test(new URL(url).pathname)) {
  console.error('Refusing: DATABASE_URL must point to a database whose name contains "sim" or "test".');
  process.exit(1);
}
const sql = createSql(url, { max: 2 });
for (const p of ['twitch', 'kick'] as const) {
  const a = new SimulatedAdapter(p);
  for (const prof of await a.getChannelsByLogin(SimulatedAdapter.channelsFor(p).map((c) => c.login))) {
    const ch = await upsertChannel(sql, prof);
    await ensureMonitoringJob(sql, ch.id, { requestedBy: 'admin', chat: true, liveIntervalS: 60 });
    await addToWatchlist(sql, ch.id);
    console.log(`simulated ${p}:${ch.login}`);
  }
}
await sql.end();
