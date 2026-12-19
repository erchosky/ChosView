/**
 * Collector + query benchmark against a throwaway database (chosview_bench).
 * Usage: node --import tsx scripts/bench/collector.ts [channels=300] [ticks=20]
 * Reports DB round trips and wall time per polling tick, and explorer/report query latency.
 */
import postgres from 'postgres';
import type { LiveStatus } from '@chosview/shared-types';
import {
  createSql,
  ensureMonitoringJob,
  listKnownChannels,
  migrate,
  seedDataSources,
  upsertChannel,
} from '@chosview/database';
import type { CapabilityReport, PlatformAdapter, Timed } from '@chosview/platform-adapters';
import { PlatformPoller } from '../../services/collector/src/poller.ts';

const N = Number(process.argv[2] ?? 300);
const TICKS = Number(process.argv[3] ?? 20);
const admin = process.env.BENCH_ADMIN_URL ?? 'postgres://chosview:chosview_dev_only@localhost:5432/postgres';
const url =
  process.env.BENCH_DATABASE_URL ?? 'postgres://chosview:chosview_dev_only@localhost:5432/chosview_bench';

const a = postgres(admin, { max: 1, onnotice: () => undefined });
await a.unsafe('DROP DATABASE IF EXISTS chosview_bench WITH (FORCE)');
await a.unsafe('CREATE DATABASE chosview_bench');
await a.end();

let queries = 0;
const sql = createSql(url, { max: 8 });
// Count round trips by wrapping the unsafe/tagged entry points through postgres.js debug hook.
const counted = postgres(url, {
  max: 8,
  onnotice: () => undefined,
  debug: () => void queries++,
  connection: { TimeZone: 'UTC' },
}) as unknown as typeof sql;
await migrate(sql);
await seedDataSources(sql);

const ids: string[] = [];
for (let i = 0; i < N; i++) {
  const ch = await upsertChannel(sql, {
    platform: 'twitch',
    platformChannelId: String(1_000_000 + i),
    login: `bench${i}`,
    displayName: `Bench ${i}`,
    avatarUrl: null,
    bannerUrl: null,
    description: null,
    broadcasterType: null,
    verified: null,
    createdAt: null,
    language: 'es',
    categoryId: '1',
    categoryName: 'G',
    title: 'T',
    tags: [],
  });
  await ensureMonitoringJob(sql, ch.id, { requestedBy: 'admin' });
  ids.push(String(1_000_000 + i));
}

let clock = Date.UTC(2026, 0, 1, 12);
class BenchAdapter implements PlatformAdapter {
  readonly platform = 'twitch' as const;
  readonly simulated = true;
  readonly liveBatchSize = 100;
  isConfigured() {
    return true;
  }
  capabilities(): CapabilityReport {
    return { platform: 'twitch', configured: true, simulated: true, features: {} };
  }
  async search() {
    return [];
  }
  async getChannelsByLogin() {
    return [];
  }
  async getChannelsById() {
    return [];
  }
  async getTopLive() {
    return [];
  }
  async getPastBroadcasts() {
    return null;
  }
  async getFollowerCount() {
    return null;
  }
  async getLiveStatus(batch: string[]): Promise<Timed<Map<string, LiveStatus>>> {
    const m = new Map<string, LiveStatus>();
    for (const id of batch)
      m.set(id, {
        platform: 'twitch',
        platformChannelId: id,
        isLive: true,
        streamKey: `s-${id}`,
        viewerCount: 1000 + Math.floor(Math.random() * 50),
        startedAt: '2026-01-01T11:00:00Z',
        title: 'T',
        categoryId: '1',
        categoryName: 'G',
        language: 'es',
        thumbnailUrl: null,
      });
    return { value: m, sourceId: 'twitch.helix.streams', fetchedAt: new Date(clock), latencyMs: 1 };
  }
}

const poller = new PlatformPoller(counted, new BenchAdapter(), 'bench', () => undefined);
const times: number[] = [];
const perTickQueries: number[] = [];
for (let t = 0; t < TICKS; t++) {
  await sql`UPDATE monitoring_jobs SET next_run_at = now() - interval '1 second', locked_until = NULL`;
  clock += 60_000;
  queries = 0;
  const start = performance.now();
  let processed = 0;
  for (;;) {
    const n = await poller.tick();
    processed += n;
    if (n === 0) break;
  }
  times.push(performance.now() - start);
  perTickQueries.push(queries);
  if (processed !== N) throw new Error(`processed ${processed}/${N}`);
}
const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const steady = times.slice(2);
console.log(
  JSON.stringify({
    channels: N,
    ticks: TICKS,
    ms_per_round_steady: Math.round(avg(steady)),
    ms_per_channel_sample: +(avg(steady) / N).toFixed(2),
    db_queries_per_channel_sample: +(avg(perTickQueries.slice(2)) / N).toFixed(2),
    errors: poller.stats.errors,
  }),
);

// Explorer query with many samples.
await sql`INSERT INTO audience_samples (channel_id, session_id, sampled_at, viewer_count, source_id)
  SELECT s.channel_id, s.id, now() - make_interval(mins => g), 1000, 'twitch.helix.streams'
  FROM stream_sessions s, generate_series(100, 1500) g`;
await sql`ANALYZE`;
let t0 = performance.now();
await listKnownChannels(sql, {
  platform: 'all',
  liveOnly: false,
  monitoredOnly: false,
  q: '',
  sort: 'viewers',
  limit: 50,
  offset: 0,
});
const explorerMs = performance.now() - t0;
t0 = performance.now();
await listKnownChannels(sql, {
  platform: 'all',
  liveOnly: false,
  monitoredOnly: false,
  q: '',
  sort: 'recent',
  limit: 200,
  offset: 0,
});
const explorer200Ms = performance.now() - t0;
const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audience_samples`;
console.log(
  JSON.stringify({
    samples_in_db: n,
    explorer_50_ms: Math.round(explorerMs),
    explorer_200_ms: Math.round(explorer200Ms),
  }),
);
await counted.end();
await sql.end();
