import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LiveStatus } from '@chosview/shared-types';
import {
  type Sql,
  createSql,
  ensureMonitoringJob,
  listKnownChannels,
  openSession,
  recentSessionsFor,
  upsertChannel,
} from '@chosview/database';
import type { PlatformAdapter } from '@chosview/platform-adapters';
import { PlatformPoller } from '../../services/collector/src/poller.ts';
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

const live = (id: string, viewers: number): LiveStatus => ({
  platform: 'twitch',
  platformChannelId: id,
  isLive: true,
  streamKey: `s-${id}`,
  viewerCount: viewers,
  startedAt: '2026-06-01T18:00:00Z',
  title: 'T',
  categoryId: 'c1',
  categoryName: 'c1',
  language: 'es',
  thumbnailUrl: null,
});

describe('batched sample storage', () => {
  it('stores and notifies every sample of a batch, and a rejected one only fails its own job', async () => {
    const viewers = new Map([
      ['880001', 100],
      ['880002', 200],
      ['880003', 3_000_000_000], // does not fit in the column
    ]);
    const ids = new Map<string, string>();
    await sql`UPDATE monitoring_jobs SET status = 'paused'`;
    for (const pid of viewers.keys()) {
      const ch = await upsertChannel(sql, profile({ platformChannelId: pid, login: `batch${pid}` }));
      await ensureMonitoringJob(sql, ch.id, { requestedBy: 'admin' });
      ids.set(pid, ch.id);
    }
    const adapter = {
      platform: 'twitch',
      simulated: true,
      liveBatchSize: 100,
      isConfigured: () => true,
      getLiveStatus: async () => ({
        value: new Map([...viewers].map(([pid, v]) => [pid, live(pid, v)])),
        sourceId: 'twitch.helix.streams',
        fetchedAt: new Date('2026-06-01T18:05:00Z'),
        latencyMs: 5,
      }),
    } as unknown as PlatformAdapter;
    const notified: { c: string; v: number }[] = [];
    const sub = await sql.listen('chosview_samples', (p) => notified.push(JSON.parse(p)));

    const poller = new PlatformPoller(sql, adapter, 'batch-worker', () => undefined);
    expect(await poller.tick()).toBe(3);
    expect(poller.stats).toMatchObject({ samples: 2, errors: 1 });

    const rows = await sql<{ pid: string; n: number; errors: number; locked: boolean }[]>`
      SELECT c.platform_channel_id AS pid, count(a.id)::int AS n, m.consecutive_errors AS errors,
             m.locked_until IS NOT NULL AS locked
      FROM channels c JOIN monitoring_jobs m ON m.channel_id = c.id LEFT JOIN audience_samples a ON a.channel_id = c.id
      WHERE c.id = ANY(${[...ids.values()]}::uuid[]) GROUP BY 1, 3, 4 ORDER BY 1`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { pid: '880001', n: 1, errors: 0, locked: false },
      { pid: '880002', n: 1, errors: 0, locked: false },
      { pid: '880003', n: 0, errors: 1, locked: false },
    ]);
    await expect.poll(() => notified.map((n) => n.v).sort()).toEqual([100, 200]);
    await sub.unlisten();
  });
});

describe('explorer and session lists', () => {
  it('pages through every channel exactly once in each order, with its aggregates', async () => {
    const created: string[] = [];
    for (let i = 0; i < 7; i++) {
      const ch = await upsertChannel(
        sql,
        profile({ platformChannelId: `89000${i}`, login: `pagetest${i}`, displayName: `Pagetest ${i}` }),
      );
      created.push(ch.id);
      for (let s = 0; s < 3; s++)
        await openSession(sql, {
          channelId: ch.id,
          key: `p${s}`,
          startedAt: new Date(Date.UTC(2026, 0, 1 + s)),
          title: null,
          categoryId: null,
          categoryName: null,
          language: null,
        }).then(({ session }) => sql`UPDATE stream_sessions SET status = 'ended' WHERE id = ${session.id}`);
    }
    for (const sort of ['viewers', 'name', 'score', 'recent'] as const) {
      const seen: string[] = [];
      for (let page = 0; page < 3; page++) {
        const rows = await listKnownChannels(sql, {
          platform: 'all',
          liveOnly: false,
          monitoredOnly: false,
          q: 'pagetest',
          sort,
          limit: 3,
          offset: page * 3,
        });
        expect(rows.every((r) => r.sessions === 3 && r.monitored === false)).toBe(true);
        seen.push(...rows.map((r) => r.id));
      }
      expect([...seen].sort()).toEqual([...created].sort());
    }
    const recent = await recentSessionsFor(sql, created, 2);
    expect(recent.size).toBe(7);
    for (const list of recent.values()) expect(list.map((s) => s.started_at.getUTCDate())).toEqual([3, 2]);
  });
});
