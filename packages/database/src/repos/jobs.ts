import type { Platform } from '@chosview/shared-types';
import type { AnySql, Sql } from '../client.ts';

export interface MonitoringJobRow {
  id: string;
  channel_id: string;
  status: 'active' | 'paused' | 'error';
  priority: number;
  live_interval_s: number;
  offline_interval_s: number;
  chat_enabled: boolean;
  next_run_at: Date;
  last_run_at: Date | null;
  consecutive_errors: number;
  last_error: string | null;
  requested_by: 'visitor' | 'admin' | 'watchlist';
  created_at: Date;
}

export interface ClaimedJob extends MonitoringJobRow {
  platform_id: Platform;
  platform_channel_id: string;
  login: string;
}

export async function ensureMonitoringJob(
  sql: AnySql,
  channelId: string,
  opts: {
    requestedBy: MonitoringJobRow['requested_by'];
    priority?: number;
    chat?: boolean;
    liveIntervalS?: number;
  },
): Promise<{ job: MonitoringJobRow; created: boolean }> {
  const [row] = await sql<(MonitoringJobRow & { inserted: boolean })[]>`
    INSERT INTO monitoring_jobs (channel_id, requested_by, priority, chat_enabled, live_interval_s)
    VALUES (${channelId}, ${opts.requestedBy}, ${opts.priority ?? 50}, ${opts.chat ?? false}, ${opts.liveIntervalS ?? 60})
    ON CONFLICT (channel_id) DO UPDATE SET
      status = 'active', next_run_at = LEAST(monitoring_jobs.next_run_at, now()),
      priority = GREATEST(monitoring_jobs.priority, EXCLUDED.priority),
      chat_enabled = monitoring_jobs.chat_enabled OR EXCLUDED.chat_enabled
    RETURNING *, (xmax = 0) AS inserted`;
  const { inserted, ...job } = row!;
  return { job, created: inserted };
}

export async function countActiveJobs(sql: AnySql): Promise<number> {
  const [r] = await sql<
    { n: number }[]
  >`SELECT count(*)::int AS n FROM monitoring_jobs WHERE status = 'active'`;
  return r!.n;
}

export async function getJobForChannel(sql: AnySql, channelId: string): Promise<MonitoringJobRow | null> {
  const [r] = await sql<MonitoringJobRow[]>`SELECT * FROM monitoring_jobs WHERE channel_id = ${channelId}`;
  return r ?? null;
}

export async function setJobStatus(
  sql: AnySql,
  channelId: string,
  status: MonitoringJobRow['status'],
): Promise<void> {
  await sql`UPDATE monitoring_jobs SET status = ${status}, next_run_at = now(), consecutive_errors = 0 WHERE channel_id = ${channelId}`;
}

export async function setJobChat(sql: AnySql, channelId: string, enabled: boolean): Promise<void> {
  await sql`UPDATE monitoring_jobs SET chat_enabled = ${enabled} WHERE channel_id = ${channelId}`;
}

export async function listJobs(sql: AnySql): Promise<
  (ClaimedJob & {
    display_name: string;
    avatar_url: string | null;
    is_live: boolean | null;
    last_viewer_count: number | null;
  })[]
> {
  return sql`
    SELECT m.*, c.platform_id, c.platform_channel_id, c.login, c.display_name, c.avatar_url, c.is_live, c.last_viewer_count
    FROM monitoring_jobs m JOIN channels c ON c.id = m.channel_id
    ORDER BY c.is_live DESC NULLS LAST, c.last_viewer_count DESC NULLS LAST, c.login`;
}

/**
 * Claims due monitoring jobs for one platform with FOR UPDATE SKIP LOCKED so several collector
 * replicas never poll the same channel. The lease (locked_until) recovers jobs from crashed workers.
 */
export async function claimDueJobs(
  sql: Sql,
  platform: Platform,
  worker: string,
  limit: number,
  leaseSeconds = 120,
): Promise<ClaimedJob[]> {
  return sql<ClaimedJob[]>`
    WITH due AS (
      SELECT m.id FROM monitoring_jobs m JOIN channels c ON c.id = m.channel_id
      WHERE m.status = 'active' AND c.platform_id = ${platform} AND m.next_run_at <= now()
        AND (m.locked_until IS NULL OR m.locked_until < now())
      ORDER BY m.priority DESC, m.next_run_at
      LIMIT ${limit}
      FOR UPDATE OF m SKIP LOCKED
    )
    UPDATE monitoring_jobs m SET locked_by = ${worker}, locked_until = now() + make_interval(secs => ${leaseSeconds})
    FROM due, channels c
    WHERE m.id = due.id AND c.id = m.channel_id
    RETURNING m.*, c.platform_id, c.platform_channel_id, c.login`;
}

export async function completeJob(sql: AnySql, jobId: string, nextInSeconds: number): Promise<void> {
  await sql`UPDATE monitoring_jobs SET locked_by = NULL, locked_until = NULL, last_run_at = now(), consecutive_errors = 0,
            last_error = NULL, next_run_at = now() + make_interval(secs => ${nextInSeconds}) WHERE id = ${jobId}`;
}

/** Bulk version of completeJob for a whole polling batch. */
export async function completeJobs(
  sql: AnySql,
  rows: { id: string; nextInSeconds: number }[],
): Promise<void> {
  if (!rows.length) return;
  await sql`UPDATE monitoring_jobs m SET locked_by = NULL, locked_until = NULL, last_run_at = now(), consecutive_errors = 0,
            last_error = NULL, next_run_at = now() + make_interval(secs => v.secs)
            FROM unnest(${rows.map((r) => r.id)}::uuid[], ${rows.map((r) => r.nextInSeconds)}::int[]) AS v(id, secs)
            WHERE m.id = v.id`;
}

/** Exponential backoff (capped at 15 min). After 20 consecutive failures the job is parked in 'error'. */
export async function failJobs(sql: AnySql, jobIds: string[], error: string): Promise<void> {
  if (!jobIds.length) return;
  await sql`UPDATE monitoring_jobs SET locked_by = NULL, locked_until = NULL, last_run_at = now(),
            consecutive_errors = consecutive_errors + 1, last_error = ${error.slice(0, 500)},
            status = CASE WHEN consecutive_errors + 1 >= 20 THEN 'error' ELSE status END,
            next_run_at = now() + make_interval(secs => LEAST(900, 30 * power(2, LEAST(consecutive_errors, 5)))::int)
            WHERE id = ANY(${jobIds}::uuid[])`;
}

export async function releaseJob(sql: AnySql, jobId: string, retryInSeconds: number): Promise<void> {
  await sql`UPDATE monitoring_jobs SET locked_by = NULL, locked_until = NULL,
            next_run_at = now() + make_interval(secs => ${retryInSeconds}) WHERE id = ${jobId}`;
}

/** Bulk release (e.g. a whole batch hit the platform rate limit). */
export async function releaseJobs(sql: AnySql, jobIds: string[], retryInSeconds: number): Promise<void> {
  if (!jobIds.length) return;
  await sql`UPDATE monitoring_jobs SET locked_by = NULL, locked_until = NULL,
            next_run_at = now() + make_interval(secs => ${retryInSeconds}) WHERE id = ANY(${jobIds}::uuid[])`;
}

export async function triggerJobNow(sql: AnySql, channelId: string): Promise<void> {
  await sql`UPDATE monitoring_jobs SET next_run_at = now() WHERE channel_id = ${channelId} AND status = 'active'`;
}

// ---------------------------------------------------------------- task queue

export interface TaskRow {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  priority: number;
  attempts: number;
  max_attempts: number;
}

export async function enqueueTask(
  sql: AnySql,
  kind: string,
  payload: Record<string, unknown>,
  opts: { priority?: number; dedupeKey?: string; runAfter?: Date; maxAttempts?: number } = {},
): Promise<boolean> {
  const rows = await sql`
    INSERT INTO task_queue (kind, payload, priority, dedupe_key, run_after, max_attempts)
    VALUES (${kind}, ${sql.json(payload as never)}, ${opts.priority ?? 50}, ${opts.dedupeKey ?? null},
            COALESCE(${opts.runAfter ?? null}::timestamptz, now()), ${opts.maxAttempts ?? 5})
    ON CONFLICT (dedupe_key) WHERE status IN ('pending', 'running') DO NOTHING RETURNING id`;
  return rows.length > 0;
}

export async function claimTask(
  sql: Sql,
  worker: string,
  kinds: string[],
  leaseSeconds = 300,
): Promise<TaskRow | null> {
  // Recover leases from crashed workers first.
  await sql`UPDATE task_queue SET status = 'pending', locked_by = NULL WHERE status = 'running' AND locked_until < now()`;
  const [row] = await sql<TaskRow[]>`
    WITH t AS (
      SELECT id FROM task_queue WHERE status = 'pending' AND run_after <= now() AND kind = ANY(${kinds})
      ORDER BY priority DESC, run_after LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE task_queue q SET status = 'running', locked_by = ${worker}, attempts = attempts + 1,
      locked_until = now() + make_interval(secs => ${leaseSeconds})
    FROM t WHERE q.id = t.id
    RETURNING q.id, q.kind, q.payload, q.priority, q.attempts, q.max_attempts`;
  return row ?? null;
}

export async function completeTask(sql: AnySql, id: string): Promise<void> {
  await sql`UPDATE task_queue SET status = 'done', finished_at = now(), locked_by = NULL, locked_until = NULL WHERE id = ${id}`;
}

export async function failTask(sql: AnySql, task: TaskRow, error: string): Promise<void> {
  const final = task.attempts >= task.max_attempts;
  await sql`UPDATE task_queue SET status = ${final ? 'failed' : 'pending'}, last_error = ${error.slice(0, 1000)},
            locked_by = NULL, locked_until = NULL, finished_at = ${final ? new Date() : null},
            run_after = now() + make_interval(secs => ${Math.min(3600, 15 * 2 ** task.attempts)})
            WHERE id = ${task.id}`;
}

export async function queueStats(sql: AnySql): Promise<{ kind: string; status: string; n: number }[]> {
  return sql`SELECT kind, status, count(*)::int AS n FROM task_queue
             WHERE status IN ('pending','running') OR finished_at > now() - interval '24 hours'
             GROUP BY kind, status ORDER BY kind, status`;
}
