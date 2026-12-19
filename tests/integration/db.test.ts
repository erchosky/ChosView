import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Sql,
  acquireTokens,
  claimDueJobs,
  claimTask,
  completeTask,
  createSql,
  enqueueTask,
  ensureMonitoringJob,
  failTask,
  hitCounter,
  insertSample,
  migrate,
  openSession,
  recordSample,
  refreshSessionAggregates,
  getSession,
  rangeStats,
  upsertChannel,
  getChannelByLogin,
} from '@chosview/database';
import { profile } from './helpers.ts';

let sql: Sql;
const url =
  process.env.TEST_DATABASE_URL ?? 'postgres://chosview:chosview_dev_only@localhost:5432/chosview_test';

beforeAll(() => {
  sql = createSql(url, { max: 4 });
});
afterAll(async () => {
  await sql.end();
});

describe('migrations', () => {
  it('are idempotent', async () => {
    const r = await migrate(sql);
    expect(r.applied).toEqual([]);
    expect(r.skipped.length).toBeGreaterThanOrEqual(2);
  });
  it('seeded the data source catalogue with experimental sources disabled', async () => {
    const rows = await sql<
      { id: string; enabled: boolean; experimental: boolean }[]
    >`SELECT id, enabled, experimental FROM data_sources`;
    expect(rows.find((r) => r.id === 'twitch.irc.anonymous')).toMatchObject({
      enabled: false,
      experimental: true,
    });
    expect(rows.filter((r) => r.experimental && r.enabled)).toEqual([]);
  });
});

describe('channels', () => {
  it('upserts by platform id and frees a login reused by another account', async () => {
    const a = await upsertChannel(sql, profile({ platformChannelId: '111', login: 'reused' }));
    const b = await upsertChannel(sql, profile({ platformChannelId: '222', login: 'reused' }));
    expect(a.id).not.toBe(b.id);
    expect((await getChannelByLogin(sql, 'twitch', 'REUSED'))?.id).toBe(b.id);
  });
});

describe('samples', () => {
  it('rejects duplicate samples for the same second and computes range statistics', async () => {
    const ch = await upsertChannel(sql, profile());
    const { session } = await openSession(sql, {
      channelId: ch.id,
      key: 's1',
      startedAt: new Date('2026-01-01T10:00:00Z'),
      title: null,
      categoryId: null,
      categoryName: null,
      language: null,
    });
    const vals = [100, 200, 300, 400];
    for (const [i, v] of vals.entries()) {
      const at = new Date(Date.UTC(2026, 0, 1, 10, i));
      expect(
        await insertSample(sql, {
          channelId: ch.id,
          sessionId: session.id,
          sampledAt: at,
          viewerCount: v,
          sourceId: 'twitch.helix.streams',
          latencyMs: 10,
          isStale: false,
          staleReason: null,
          categoryId: null,
        }),
      ).toBe(true);
    }
    expect(
      await insertSample(sql, {
        channelId: ch.id,
        sessionId: session.id,
        sampledAt: new Date(Date.UTC(2026, 0, 1, 10, 0, 0, 400)),
        viewerCount: 5,
        sourceId: 'twitch.helix.streams',
        latencyMs: 1,
        isStale: false,
        staleReason: null,
        categoryId: null,
      }),
    ).toBe(false);
    const st = await rangeStats(
      sql,
      ch.id,
      new Date('2026-01-01T09:00:00Z'),
      new Date('2026-01-01T11:00:00Z'),
    );
    expect(st).toMatchObject({ samples: 4, peak: 400, avg: 250, median: 250 });
    // Trapezoid: (150 + 250 + 350) viewer-minutes = 750 / 60 h
    expect(st.watch_hours_estimated).toBeCloseTo(12.5, 5);
  });
});

describe('incremental session aggregates', () => {
  it('match an exact recomputation and ignore duplicates', async () => {
    const ch = await upsertChannel(sql, profile());
    const { session } = await openSession(sql, {
      channelId: ch.id,
      key: 'inc',
      startedAt: new Date('2026-02-01T10:00:00Z'),
      title: null,
      categoryId: null,
      categoryName: null,
      language: null,
    });
    const values = [120, 340, 90, 560, 410, 333, 1, 777];
    for (const [i, v] of values.entries()) {
      const base = {
        channelId: ch.id,
        sessionId: session.id,
        viewerCount: v,
        sourceId: 'twitch.helix.streams',
        latencyMs: 1,
        isStale: false,
        staleReason: null,
        categoryId: null,
      };
      expect(await recordSample(sql, { ...base, sampledAt: new Date(Date.UTC(2026, 1, 1, 10, i)) })).toBe(
        true,
      );
      expect(await recordSample(sql, { ...base, sampledAt: new Date(Date.UTC(2026, 1, 1, 10, i)) })).toBe(
        false,
      );
    }
    const inc = (await getSession(sql, session.id))!;
    await refreshSessionAggregates(sql, session.id);
    const exact = (await getSession(sql, session.id))!;
    expect(inc.sample_count).toBe(exact.sample_count);
    expect(inc.peak_viewers).toBe(exact.peak_viewers);
    expect(inc.avg_viewers).toBeCloseTo(exact.avg_viewers!, 2);
    expect(inc.first_sample_at?.toISOString()).toBe(exact.first_sample_at?.toISOString());
    expect(inc.last_sample_at?.toISOString()).toBe(exact.last_sample_at?.toISOString());
  });
});

describe('monitoring jobs', () => {
  it('never hands the same job to two workers (SKIP LOCKED)', async () => {
    for (let i = 0; i < 30; i++) {
      const ch = await upsertChannel(sql, profile({ platform: 'kick', login: `k${i}x${Date.now() % 1000}` }));
      await ensureMonitoringJob(sql, ch.id, { requestedBy: 'visitor' });
    }
    const other = createSql(url, { max: 2 });
    const [a, b] = await Promise.all([
      claimDueJobs(sql, 'kick', 'w1', 20),
      claimDueJobs(other, 'kick', 'w2', 20),
    ]);
    await other.end();
    const ids = [...a, ...b].map((j) => j.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(30);
  });
});

describe('task queue', () => {
  it('deduplicates pending tasks, retries with backoff and fails after max attempts', async () => {
    expect(await enqueueTask(sql, 'unit_kind', { a: 1 }, { dedupeKey: 'dup-1', maxAttempts: 2 })).toBe(true);
    expect(await enqueueTask(sql, 'unit_kind', { a: 1 }, { dedupeKey: 'dup-1' })).toBe(false);
    const t1 = (await claimTask(sql, 'w', ['unit_kind']))!;
    await failTask(sql, t1, 'boom');
    expect(await claimTask(sql, 'w', ['unit_kind'])).toBeNull(); // backoff
    await sql`UPDATE task_queue SET run_after = now() WHERE id = ${t1.id}`;
    const t2 = (await claimTask(sql, 'w', ['unit_kind']))!;
    expect(t2.attempts).toBe(2);
    await failTask(sql, t2, 'boom again');
    const [row] = await sql<{ status: string }[]>`SELECT status FROM task_queue WHERE id = ${t1.id}`;
    expect(row!.status).toBe('failed');
    expect(await enqueueTask(sql, 'unit_kind', {}, { dedupeKey: 'dup-1' })).toBe(true); // failed tasks free the key
    const t3 = (await claimTask(sql, 'w', ['unit_kind']))!;
    await completeTask(sql, t3.id);
  });
});

describe('shared rate budget and abuse counters', () => {
  it('grants tokens until the reserve and reports wait time', async () => {
    const spec = { key: 'test:bucket', capacity: 10, refillPerSecond: 0.001 };
    let granted = 0;
    for (let i = 0; i < 12; i++) if ((await acquireTokens(sql, spec, 1, 2)).granted) granted++;
    expect(granted).toBe(8);
    const r = await acquireTokens(sql, spec, 1, 2);
    expect(r.granted).toBe(false);
    expect(r.waitMs).toBeGreaterThan(0);
    expect((await acquireTokens(sql, spec, 1, 0)).granted).toBe(true); // interactive may use the reserve
  });
  it('limits requests per window', async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await hitCounter(sql, 'test:ip', 60, 3)).allowed);
    expect(results).toEqual([true, true, true, false]);
  });
});
