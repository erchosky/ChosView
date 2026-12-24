import type { AnySql } from '../client.ts';

export interface SampleRow {
  id: string;
  channel_id: string;
  session_id: string | null;
  sampled_at: Date;
  viewer_count: number;
  source_id: string;
  fetch_latency_ms: number | null;
  is_stale: boolean;
  stale_reason: string | null;
  category_id: string | null;
}

export interface NewSample {
  channelId: string;
  sessionId: string | null;
  sampledAt: Date;
  viewerCount: number;
  sourceId: string;
  latencyMs: number | null;
  isStale: boolean;
  staleReason: string | null;
  categoryId: string | null;
}

/** Inserts a sample; returns false if a sample with the same (channel, second) already exists. */
export async function insertSample(sql: AnySql, s: NewSample): Promise<boolean> {
  const at = new Date(Math.floor(s.sampledAt.getTime() / 1000) * 1000);
  const rows = await sql`
    INSERT INTO audience_samples (channel_id, session_id, sampled_at, viewer_count, source_id, fetch_latency_ms, is_stale, stale_reason, category_id)
    VALUES (${s.channelId}, ${s.sessionId}, ${at}, ${s.viewerCount}, ${s.sourceId}, ${s.latencyMs}, ${s.isStale}, ${s.staleReason}, ${s.categoryId})
    ON CONFLICT (channel_id, sampled_at) DO NOTHING RETURNING id`;
  return rows.length > 0;
}

/**
 * Hot path of the collector: inserts the samples of a polling batch (one per channel), updates the session
 * aggregates incrementally and notifies real-time listeners, all in ONE round trip and one commit. Returns
 * the ids of the channels whose sample was stored (duplicates of the same second are skipped).
 * Exact aggregates are recomputed once when the session closes (refreshSessionAggregates).
 */
export async function recordSamples(sql: AnySql, samples: NewSample[]): Promise<Set<string>> {
  if (!samples.length) return new Set();
  const rows = await sql<{ channel_id: string }[]>`
    WITH ins AS (
      INSERT INTO audience_samples (channel_id, session_id, sampled_at, viewer_count, source_id, fetch_latency_ms, is_stale, stale_reason, category_id)
      SELECT * FROM unnest(
        ${samples.map((s) => s.channelId)}::uuid[], ${samples.map((s) => s.sessionId)}::uuid[],
        ${samples.map((s) => new Date(Math.floor(s.sampledAt.getTime() / 1000) * 1000).toISOString())}::timestamptz[],
        ${samples.map((s) => s.viewerCount)}::int[], ${samples.map((s) => s.sourceId)}::text[],
        ${samples.map((s) => s.latencyMs)}::int[], ${samples.map((s) => s.isStale)}::bool[],
        ${samples.map((s) => s.staleReason)}::text[], ${samples.map((s) => s.categoryId)}::text[])
      ON CONFLICT (channel_id, sampled_at) DO NOTHING
      RETURNING channel_id, session_id, sampled_at, viewer_count, is_stale
    ), upd AS (
      UPDATE stream_sessions ss SET
        sample_count = ss.sample_count + 1,
        peak_viewers = GREATEST(COALESCE(ss.peak_viewers, ins.viewer_count), ins.viewer_count),
        avg_viewers = ((COALESCE(ss.avg_viewers, 0)::float8 * ss.sample_count + ins.viewer_count) / (ss.sample_count + 1))::real,
        first_sample_at = LEAST(COALESCE(ss.first_sample_at, ins.sampled_at), ins.sampled_at),
        last_sample_at = GREATEST(COALESCE(ss.last_sample_at, ins.sampled_at), ins.sampled_at)
      FROM ins WHERE ss.id = ins.session_id
    )
    SELECT channel_id,
           pg_notify('chosview_samples', json_build_object('c', channel_id, 'v', viewer_count, 't', sampled_at, 's', is_stale)::text) AS notified
    FROM ins`;
  return new Set(rows.map((r) => r.channel_id));
}

/** Single-sample version of recordSamples; returns false for duplicates (same second). */
export async function recordSample(sql: AnySql, s: NewSample): Promise<boolean> {
  return (await recordSamples(sql, [s])).size > 0;
}

export async function lastSamples(sql: AnySql, channelId: string, n: number): Promise<SampleRow[]> {
  return sql<
    SampleRow[]
  >`SELECT * FROM audience_samples WHERE channel_id = ${channelId} ORDER BY sampled_at DESC LIMIT ${n}`;
}

export async function sessionSamples(sql: AnySql, sessionId: string): Promise<SampleRow[]> {
  return sql<SampleRow[]>`SELECT * FROM audience_samples WHERE session_id = ${sessionId} ORDER BY sampled_at`;
}

export interface SeriesPoint {
  t: Date;
  viewers: number;
  min: number;
  max: number;
  n: number;
  stale: boolean;
  session_id: string | null;
}

/**
 * Time series for charts. Raw samples when the range is short; otherwise bucketed server-side
 * (falls back to hourly rollups for ranges older than the raw retention window).
 */
export async function channelSeries(
  sql: AnySql,
  channelId: string,
  from: Date,
  to: Date,
  maxPoints = 1500,
): Promise<SeriesPoint[]> {
  const spanSec = Math.max(1, (to.getTime() - from.getTime()) / 1000);
  const bucketSec = Math.max(60, Math.ceil(spanSec / maxPoints / 60) * 60);
  const raw = await sql<SeriesPoint[]>`
    SELECT to_timestamp(floor(extract(epoch FROM sampled_at) / ${bucketSec}) * ${bucketSec}) AS t,
           round(avg(viewer_count))::int AS viewers, min(viewer_count)::int AS min, max(viewer_count)::int AS max,
           count(*)::int AS n, bool_or(is_stale) AS stale, (array_agg(session_id))[1] AS session_id
    FROM audience_samples WHERE channel_id = ${channelId} AND sampled_at BETWEEN ${from} AND ${to}
    GROUP BY 1 ORDER BY 1`;
  const firstRaw = raw[0]?.t;
  if (firstRaw && firstRaw.getTime() - from.getTime() < bucketSec * 1000 * 2) return raw;
  const rolled = await sql<SeriesPoint[]>`
    SELECT bucket AS t, round(avg_viewers)::int AS viewers, min_viewers AS min, max_viewers AS max, samples AS n,
           false AS stale, session_id
    FROM audience_rollups_hourly WHERE channel_id = ${channelId} AND bucket BETWEEN ${from} AND ${firstRaw ?? to}
      AND bucket < ${firstRaw ?? to}
    ORDER BY bucket`;
  return [...rolled, ...raw];
}

export interface RangeStats {
  samples: number;
  sessions: number;
  current: number | null;
  peak: number | null;
  avg: number | null;
  median: number | null;
  stddev: number | null;
  cv: number | null;
  p10: number | null;
  p90: number | null;
  hours_streamed: number;
  watch_hours_estimated: number | null;
  stale_samples: number;
  first_sample_at: Date | null;
  last_sample_at: Date | null;
}

/**
 * Statistics over collected samples. Every value is 'calculated' from official samples;
 * watch hours are 'estimated' (trapezoidal integration, capped gaps).
 */
export async function rangeStats(
  sql: AnySql,
  channelId: string,
  from: Date,
  to: Date,
  maxGapSec = 600,
): Promise<RangeStats> {
  const [row] = await sql<RangeStats[]>`
    WITH a AS (
      SELECT sampled_at, viewer_count, is_stale, session_id,
             lead(sampled_at) OVER (PARTITION BY session_id ORDER BY sampled_at) AS next_at,
             lead(viewer_count) OVER (PARTITION BY session_id ORDER BY sampled_at) AS next_v
      FROM audience_samples WHERE channel_id = ${channelId} AND sampled_at BETWEEN ${from} AND ${to}
    ), sess AS (
      SELECT GREATEST(started_at, ${from}) AS s, LEAST(COALESCE(ended_at, last_sample_at, now()), ${to}) AS e
      FROM stream_sessions WHERE channel_id = ${channelId} AND started_at <= ${to} AND COALESCE(ended_at, now()) >= ${from}
    )
    SELECT count(*)::int AS samples,
      (SELECT count(*)::int FROM sess) AS sessions,
      (SELECT viewer_count FROM a ORDER BY sampled_at DESC LIMIT 1) AS current,
      max(viewer_count)::int AS peak, avg(viewer_count)::float8 AS avg,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY viewer_count)::float8 AS median,
      stddev_samp(viewer_count)::float8 AS stddev,
      (stddev_samp(viewer_count) / NULLIF(avg(viewer_count), 0))::float8 AS cv,
      percentile_cont(0.1) WITHIN GROUP (ORDER BY viewer_count)::float8 AS p10,
      percentile_cont(0.9) WITHIN GROUP (ORDER BY viewer_count)::float8 AS p90,
      COALESCE((SELECT sum(EXTRACT(EPOCH FROM (e - s))) / 3600 FROM sess WHERE e > s), 0)::float8 AS hours_streamed,
      (sum(CASE WHEN next_at IS NOT NULL AND EXTRACT(EPOCH FROM (next_at - sampled_at)) <= ${maxGapSec}
                THEN (viewer_count + next_v) / 2.0 * EXTRACT(EPOCH FROM (next_at - sampled_at)) END) / 3600)::float8 AS watch_hours_estimated,
      count(*) FILTER (WHERE is_stale)::int AS stale_samples,
      min(sampled_at) AS first_sample_at, max(sampled_at) AS last_sample_at
    FROM a`;
  return row!;
}
