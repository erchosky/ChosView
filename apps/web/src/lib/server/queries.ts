import 'server-only';
import type { Classification, Platform } from '@chosview/shared-types';
import { db } from './db';

export interface RecentRun {
  id: string;
  channel_id: string;
  session_id: string | null;
  created_at: Date;
  score: number | null;
  confidence: number;
  classification: Classification;
  provisional: boolean;
  sample_count: number;
  algorithm_version: string;
  login: string;
  display_name: string;
  platform_id: Platform;
  avatar_url: string | null;
  anomalies: number;
}

export async function recentRuns(
  limit = 12,
  opts: { finalOnly?: boolean; minClass?: boolean } = {},
): Promise<RecentRun[]> {
  const sql = db();
  return sql<RecentRun[]>`
    SELECT r.id, r.channel_id, r.session_id, r.created_at, r.score, r.confidence, r.classification, r.provisional, r.sample_count, r.algorithm_version,
           c.login, c.display_name, c.platform_id, c.avatar_url,
           (SELECT count(*)::int FROM anomalies a WHERE a.run_id = r.id) AS anomalies
    FROM analysis_runs r JOIN channels c ON c.id = r.channel_id
    WHERE (NOT ${opts.finalOnly ?? false} OR NOT r.provisional)
      AND (NOT ${opts.minClass ?? false} OR r.classification IN ('mild','moderate','significant'))
    ORDER BY r.created_at DESC LIMIT ${limit}`;
}

export async function recentSamples(channelId: string, minutes: number): Promise<{ t: Date; v: number }[]> {
  return db()<{ t: Date; v: number }[]>`SELECT sampled_at AS t, viewer_count AS v FROM audience_samples
    WHERE channel_id = ${channelId} AND sampled_at > now() - make_interval(mins => ${minutes}) ORDER BY sampled_at`;
}

export async function sparklines(channelIds: string[], points = 60): Promise<Map<string, number[]>> {
  if (!channelIds.length) return new Map();
  const rows = await db()<{ channel_id: string; v: number[] }[]>`
    SELECT channel_id, (array_agg(viewer_count ORDER BY sampled_at DESC))[1:${points}] AS v
    FROM audience_samples WHERE channel_id = ANY(${channelIds}::uuid[]) AND sampled_at > now() - interval '6 hours'
    GROUP BY channel_id`;
  return new Map(rows.map((r) => [r.channel_id, [...r.v].reverse()]));
}

type GlobalCounts = {
  channels: number;
  monitored: number;
  samples: number;
  sessions: number;
  anomalies: number;
};
const g = globalThis as unknown as { __chosviewCounts?: { at: number; value: Promise<GlobalCounts> } };
const COUNTS_TTL_MS = 60_000;

/**
 * Instance-wide totals for the home page. Exact counts over the sample table grow with the data, so the
 * result is shared by all visitors for one minute (a failed query is not cached).
 */
export function globalCounts(): Promise<GlobalCounts> {
  const hit = g.__chosviewCounts;
  if (hit && Date.now() - hit.at < COUNTS_TTL_MS) return hit.value;
  const value = queryGlobalCounts();
  g.__chosviewCounts = { at: Date.now(), value };
  value.catch(() => {
    if (g.__chosviewCounts?.value === value) g.__chosviewCounts = undefined;
  });
  return value;
}

async function queryGlobalCounts(): Promise<GlobalCounts> {
  const [r] = await db()<GlobalCounts[]>`
    SELECT (SELECT count(*)::int FROM channels) AS channels,
           (SELECT count(*)::int FROM monitoring_jobs WHERE status = 'active') AS monitored,
           (SELECT count(*)::int FROM audience_samples) AS samples,
           (SELECT count(*)::int FROM stream_sessions) AS sessions,
           (SELECT count(*)::int FROM anomalies) AS anomalies`;
  return r!;
}

/** Empirical refresh cadence of each platform counter (Research Lab). */
export async function cadenceStudy(): Promise<
  {
    platform_id: Platform;
    source_id: string;
    samples: number;
    repeat_fraction: number | null;
    median_interval_s: number | null;
    stale_fraction: number | null;
    p50_latency_ms: number | null;
    p95_latency_ms: number | null;
  }[]
> {
  return db()`
    WITH s AS (
      SELECT c.platform_id, a.source_id, a.viewer_count, a.is_stale, a.fetch_latency_ms,
             a.viewer_count = lag(a.viewer_count) OVER w AS repeat,
             EXTRACT(EPOCH FROM (a.sampled_at - lag(a.sampled_at) OVER w)) AS dt
      FROM audience_samples a JOIN channels c ON c.id = a.channel_id
      WHERE a.sampled_at > now() - interval '7 days' AND a.session_id IS NOT NULL
      WINDOW w AS (PARTITION BY a.session_id ORDER BY a.sampled_at)
    )
    SELECT platform_id, source_id, count(*)::int AS samples,
           (avg(CASE WHEN repeat THEN 1.0 ELSE 0.0 END))::float8 AS repeat_fraction,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY dt)::float8 AS median_interval_s,
           (avg(CASE WHEN is_stale THEN 1.0 ELSE 0.0 END))::float8 AS stale_fraction,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY fetch_latency_ms)::float8 AS p50_latency_ms,
           percentile_cont(0.95) WITHIN GROUP (ORDER BY fetch_latency_ms)::float8 AS p95_latency_ms
    FROM s GROUP BY 1, 2 ORDER BY 1, 2`;
}

/** Distribution of the length of runs of identical consecutive values (how long a counter stays frozen). */
export async function repeatRunHistogram(platform: Platform): Promise<{ run_len: number; n: number }[]> {
  return db()`
    WITH s AS (
      SELECT a.session_id, a.sampled_at, a.viewer_count,
             CASE WHEN a.viewer_count = lag(a.viewer_count) OVER w THEN 0 ELSE 1 END AS brk
      FROM audience_samples a JOIN channels c ON c.id = a.channel_id
      WHERE c.platform_id = ${platform} AND a.sampled_at > now() - interval '7 days' AND a.session_id IS NOT NULL
      WINDOW w AS (PARTITION BY a.session_id ORDER BY a.sampled_at)
    ), g AS (SELECT session_id, sum(brk) OVER (PARTITION BY session_id ORDER BY sampled_at) AS grp FROM s)
    SELECT LEAST(run_len, 10)::int AS run_len, count(*)::int AS n FROM (SELECT session_id, grp, count(*) AS run_len FROM g GROUP BY 1, 2) x
    GROUP BY 1 ORDER BY 1`;
}
