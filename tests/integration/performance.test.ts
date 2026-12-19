import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Sql,
  channelSeries,
  createSql,
  openSession,
  rangeStats,
  upsertChannel,
} from '@chosview/database';
import { profile } from './helpers.ts';

let sql: Sql;
const url =
  process.env.TEST_DATABASE_URL ?? 'postgres://chosview:chosview_dev_only@localhost:5432/chosview_test';
beforeAll(() => {
  sql = createSql(url, { max: 2 });
});
afterAll(async () => {
  await sql.end();
});

describe('time-series query performance', () => {
  it('serves 90 days of 1-minute samples (~130k rows) as a chart series and statistics quickly', async () => {
    const ch = await upsertChannel(sql, profile({ login: 'perfchannel' }));
    const start = new Date('2026-01-01T00:00:00Z');
    const { session } = await openSession(sql, {
      channelId: ch.id,
      key: 'perf',
      startedAt: start,
      title: null,
      categoryId: null,
      categoryName: null,
      language: null,
    });
    await sql`
      INSERT INTO audience_samples (channel_id, session_id, sampled_at, viewer_count, source_id)
      SELECT ${ch.id}, ${session.id}, ${start}::timestamptz + make_interval(mins => g), 1000 + (g % 97), 'twitch.helix.streams'
      FROM generate_series(0, 129599) g`;
    await sql`ANALYZE audience_samples`;
    const to = new Date(start.getTime() + 90 * 86400_000);
    let t = performance.now();
    const series = await channelSeries(sql, ch.id, start, to);
    const seriesMs = performance.now() - t;
    t = performance.now();
    const stats = await rangeStats(sql, ch.id, start, to);
    const statsMs = performance.now() - t;
    expect(series.length).toBeLessThanOrEqual(1600);
    expect(stats.samples).toBe(129600);
    expect(seriesMs).toBeLessThan(1500);
    expect(statsMs).toBeLessThan(2500);
    console.log(
      `series ${series.length} points in ${seriesMs.toFixed(0)} ms; stats in ${statsMs.toFixed(0)} ms`,
    );
  });
});
