import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import type { Sql } from '../client.ts';
import { getSettings } from './ops.ts';

/** Rolls raw samples into hourly aggregates (idempotent; recomputes the last `hours` hours). */
export async function rollupHourly(sql: Sql, hours = 3): Promise<number> {
  const rows = await sql`
    INSERT INTO audience_rollups_hourly (channel_id, bucket, session_id, samples, min_viewers, max_viewers, avg_viewers)
    SELECT channel_id, date_trunc('hour', sampled_at), (array_agg(session_id ORDER BY sampled_at))[1],
           count(*)::int, min(viewer_count), max(viewer_count), avg(viewer_count)::real
    FROM audience_samples WHERE sampled_at >= date_trunc('hour', now()) - make_interval(hours => ${hours})
    GROUP BY 1, 2
    ON CONFLICT (channel_id, bucket) DO UPDATE SET samples = EXCLUDED.samples, min_viewers = EXCLUDED.min_viewers,
      max_viewers = EXCLUDED.max_viewers, avg_viewers = EXCLUDED.avg_viewers, session_id = EXCLUDED.session_id
    RETURNING 1`;
  return rows.length;
}

export interface RetentionResult {
  archivedFiles: string[];
  deletedSamples: number;
  deletedChat: number;
  purged: Record<string, number>;
}

/**
 * Retention: raw samples older than the configured window are archived to gzip NDJSON (when enabled)
 * and deleted; hourly rollups, sessions, analyses and the evidence ledger are kept.
 */
export async function applyRetention(sql: Sql, archiveDir: string | null): Promise<RetentionResult> {
  const s = await getSettings(sql);
  const cutoff = new Date(Date.now() - s['retention.raw_samples_days'] * 86400_000);
  const chatCutoff = new Date(Date.now() - s['retention.chat_metrics_days'] * 86400_000);
  const result: RetentionResult = { archivedFiles: [], deletedSamples: 0, deletedChat: 0, purged: {} };

  await rollupHourly(sql, 24 * 2);
  if (archiveDir && s['retention.archive_before_delete']) {
    const old = await sql<
      {
        channel_id: string;
        sampled_at: Date;
        viewer_count: number;
        session_id: string | null;
        source_id: string;
        is_stale: boolean;
      }[]
    >`
      SELECT channel_id, sampled_at, viewer_count, session_id, source_id, is_stale FROM audience_samples
      WHERE sampled_at < ${cutoff} ORDER BY sampled_at LIMIT 500000`;
    if (old.length) {
      await mkdir(archiveDir, { recursive: true });
      const file = path.join(
        archiveDir,
        `audience_samples_${old[0]!.sampled_at.toISOString().slice(0, 10)}_${Date.now()}.ndjson.gz`,
      );
      await writeFile(file, gzipSync(old.map((r) => JSON.stringify(r)).join('\n')));
      result.archivedFiles.push(file);
    }
  }
  result.deletedSamples = (
    await sql`DELETE FROM audience_samples WHERE sampled_at < ${cutoff} RETURNING 1`
  ).length;
  result.deletedChat = (
    await sql`DELETE FROM chat_metrics WHERE bucket_start < ${chatCutoff} RETURNING 1`
  ).length;
  result.purged.api_cache = (await sql`DELETE FROM api_cache WHERE expires_at < now() RETURNING 1`).length;
  result.purged.request_counters = (
    await sql`DELETE FROM request_counters WHERE window_start < now() - interval '2 days' RETURNING 1`
  ).length;
  result.purged.user_sessions = (
    await sql`DELETE FROM user_sessions WHERE expires_at < now() RETURNING 1`
  ).length;
  result.purged.webhook_receipts = (
    await sql`DELETE FROM webhook_receipts WHERE received_at < now() - interval '2 days' RETURNING 1`
  ).length;
  result.purged.chat_staging = (
    await sql`DELETE FROM chat_message_staging WHERE received_at < now() - interval '1 hour' RETURNING 1`
  ).length;
  result.purged.task_queue = (
    await sql`DELETE FROM task_queue WHERE status IN ('done','failed') AND finished_at < now() - interval '14 days' RETURNING 1`
  ).length;
  return result;
}
