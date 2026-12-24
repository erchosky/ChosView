import type { AnySql } from '../client.ts';
import { isUuid } from './channels.ts';

export interface SessionRow {
  id: string;
  channel_id: string;
  platform_stream_key: string;
  started_at: Date;
  ended_at: Date | null;
  first_sample_at: Date | null;
  last_sample_at: Date | null;
  title: string | null;
  category_id: string | null;
  category_name: string | null;
  language: string | null;
  peak_viewers: number | null;
  avg_viewers: number | null;
  sample_count: number;
  status: 'live' | 'ended';
  end_detected_by: string | null;
}

export async function getLiveSession(sql: AnySql, channelId: string): Promise<SessionRow | null> {
  const [row] = await sql<
    SessionRow[]
  >`SELECT * FROM stream_sessions WHERE channel_id = ${channelId} AND status = 'live'`;
  return row ?? null;
}

/** Live sessions for many channels in one query (collector batch). */
export async function liveSessionsFor(sql: AnySql, channelIds: string[]): Promise<Map<string, SessionRow>> {
  if (!channelIds.length) return new Map();
  const rows = await sql<
    SessionRow[]
  >`SELECT * FROM stream_sessions WHERE status = 'live' AND channel_id = ANY(${channelIds}::uuid[])`;
  return new Map(rows.map((r) => [r.channel_id, r]));
}

/** Latest sessions of many channels in one query (newest first per channel). */
export async function recentSessionsFor(
  sql: AnySql,
  channelIds: string[],
  perChannel: number,
): Promise<Map<string, SessionRow[]>> {
  const out = new Map<string, SessionRow[]>();
  if (!channelIds.length) return out;
  const rows = await sql<SessionRow[]>`
    SELECT s.* FROM unnest(${[...new Set(channelIds)]}::uuid[]) AS c(id)
    CROSS JOIN LATERAL (SELECT * FROM stream_sessions WHERE channel_id = c.id
                        ORDER BY started_at DESC LIMIT ${perChannel}) s
    ORDER BY s.channel_id, s.started_at DESC`;
  for (const r of rows) {
    const list = out.get(r.channel_id) ?? [];
    list.push(r);
    out.set(r.channel_id, list);
  }
  return out;
}

export interface OpenSessionInput {
  channelId: string;
  key: string;
  startedAt: Date;
  title: string | null;
  categoryId: string | null;
  categoryName: string | null;
  language: string | null;
}

export async function openSession(
  sql: AnySql,
  s: OpenSessionInput,
): Promise<{ session: SessionRow; created: boolean }> {
  const [existing] = await sql<
    SessionRow[]
  >`SELECT * FROM stream_sessions WHERE channel_id = ${s.channelId} AND platform_stream_key = ${s.key}`;
  if (existing) {
    if (existing.status === 'ended') {
      // The platform reports the same stream again (flap / premature end detection): reopen it.
      await sql`UPDATE stream_sessions SET status = 'ended' WHERE channel_id = ${s.channelId} AND status = 'live' AND id <> ${existing.id}`;
      const [re] = await sql<
        SessionRow[]
      >`UPDATE stream_sessions SET status = 'live', ended_at = NULL, end_detected_by = NULL
                                            WHERE id = ${existing.id} RETURNING *`;
      return { session: re!, created: false };
    }
    return { session: existing, created: false };
  }
  const [row] = await sql<SessionRow[]>`
    INSERT INTO stream_sessions (channel_id, platform_stream_key, started_at, title, category_id, category_name, language)
    VALUES (${s.channelId}, ${s.key}, ${s.startedAt}, ${s.title}, ${s.categoryId}, ${s.categoryName}, ${s.language})
    RETURNING *`;
  return { session: row!, created: true };
}

export async function closeSession(
  sql: AnySql,
  sessionId: string,
  fallbackEnd: Date,
  detectedBy: string,
): Promise<SessionRow | null> {
  const [row] = await sql<SessionRow[]>`
    UPDATE stream_sessions s SET status = 'ended', end_detected_by = ${detectedBy},
      ended_at = GREATEST(s.started_at, COALESCE(s.last_sample_at, ${fallbackEnd}))
    WHERE id = ${sessionId} AND status = 'live' RETURNING *`;
  return row ?? null;
}

/** Recompute denormalised aggregates (uses the session index; called after each inserted sample). */
export async function refreshSessionAggregates(sql: AnySql, sessionId: string): Promise<void> {
  await sql`
    UPDATE stream_sessions s SET
      sample_count = a.n, peak_viewers = a.peak, avg_viewers = a.avg, first_sample_at = a.first, last_sample_at = a.last
    FROM (SELECT count(*)::int AS n, max(viewer_count) AS peak, avg(viewer_count)::real AS avg,
                 min(sampled_at) AS first, max(sampled_at) AS last
          FROM audience_samples WHERE session_id = ${sessionId}) a
    WHERE s.id = ${sessionId}`;
}

export async function updateSessionMeta(
  sql: AnySql,
  sessionId: string,
  m: { title: string | null; categoryId: string | null; categoryName: string | null },
): Promise<void> {
  await sql`UPDATE stream_sessions SET title = COALESCE(${m.title}, title), category_id = COALESCE(${m.categoryId}, category_id),
            category_name = COALESCE(${m.categoryName}, category_name) WHERE id = ${sessionId}`;
}

export async function listSessions(
  sql: AnySql,
  channelId: string,
  from: Date,
  to: Date,
  limit = 500,
): Promise<SessionRow[]> {
  return sql<SessionRow[]>`
    SELECT * FROM stream_sessions WHERE channel_id = ${channelId}
      AND started_at <= ${to} AND COALESCE(ended_at, now()) >= ${from}
    ORDER BY started_at DESC LIMIT ${limit}`;
}

export async function getSession(sql: AnySql, id: string): Promise<SessionRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await sql<SessionRow[]>`SELECT * FROM stream_sessions WHERE id = ${id}`;
  return row ?? null;
}

/** Sessions stuck in 'live' because the collector was down when they ended. */
export async function staleLiveSessions(sql: AnySql, olderThanSeconds: number): Promise<SessionRow[]> {
  return sql<SessionRow[]>`SELECT s.* FROM stream_sessions s
    LEFT JOIN monitoring_jobs m ON m.channel_id = s.channel_id AND m.status = 'active'
    WHERE s.status = 'live' AND m.id IS NULL
      AND COALESCE(s.last_sample_at, s.started_at) < now() - make_interval(secs => ${olderThanSeconds})`;
}

/** Per-session summaries for the forensic baseline (ended sessions only, newest first). */
export interface SessionSummaryRow {
  session_id: string;
  started_at: Date;
  duration_minutes: number;
  avg_viewers: number;
  peak_viewers: number;
  median_viewers: number;
  rel_volatility: number | null;
  msgs_per_viewer: number | null;
}

export async function sessionSummaries(
  sql: AnySql,
  channelId: string,
  excludeSessionId: string | null,
  limit = 30,
): Promise<SessionSummaryRow[]> {
  return sql<SessionSummaryRow[]>`
    WITH s AS (
      SELECT * FROM stream_sessions WHERE channel_id = ${channelId} AND status = 'ended' AND sample_count >= 10
        AND (${excludeSessionId}::uuid IS NULL OR id <> ${excludeSessionId}::uuid)
      ORDER BY started_at DESC LIMIT ${limit}
    ), d AS (
      SELECT a.session_id, a.viewer_count,
             a.viewer_count - lag(a.viewer_count) OVER (PARTITION BY a.session_id ORDER BY a.sampled_at) AS diff
      FROM audience_samples a JOIN s ON s.id = a.session_id WHERE NOT a.is_stale
    ), agg AS (
      SELECT session_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY viewer_count) AS median,
             stddev_samp(diff) / NULLIF(avg(viewer_count), 0) AS rel_vol
      FROM d GROUP BY session_id
    ), chat AS (
      SELECT cm.session_id, sum(cm.messages)::float8 / NULLIF(sum(cm.bucket_seconds) / 60.0, 0) AS mpm
      FROM chat_metrics cm JOIN s ON s.id = cm.session_id GROUP BY cm.session_id
    )
    SELECT s.id AS session_id, s.started_at,
           (EXTRACT(EPOCH FROM (COALESCE(s.ended_at, s.last_sample_at) - s.started_at)) / 60)::float8 AS duration_minutes,
           COALESCE(s.avg_viewers, 0)::float8 AS avg_viewers, COALESCE(s.peak_viewers, 0)::float8 AS peak_viewers,
           COALESCE(agg.median, 0)::float8 AS median_viewers, agg.rel_vol::float8 AS rel_volatility,
           (chat.mpm / NULLIF(s.avg_viewers, 0))::float8 AS msgs_per_viewer
    FROM s LEFT JOIN agg ON agg.session_id = s.id LEFT JOIN chat ON chat.session_id = s.id
    ORDER BY s.started_at DESC`;
}
