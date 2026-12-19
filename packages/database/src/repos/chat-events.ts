import type { AnySql } from '../client.ts';

export interface ChatMetricRow {
  channel_id: string;
  session_id: string | null;
  bucket_start: Date;
  bucket_seconds: number;
  messages: number;
  unique_chatters: number;
  new_chatters: number;
  repeated_messages: number;
  avg_similarity: number | null;
  emote_only: number;
  source_id: string;
}

export async function upsertChatMetric(
  sql: AnySql,
  m: Omit<ChatMetricRow, 'session_id'> & { session_id: string | null },
): Promise<void> {
  await sql`
    INSERT INTO chat_metrics (channel_id, session_id, bucket_start, bucket_seconds, messages, unique_chatters, new_chatters,
                              repeated_messages, avg_similarity, emote_only, source_id)
    VALUES (${m.channel_id}, ${m.session_id}, ${m.bucket_start}, ${m.bucket_seconds}, ${m.messages}, ${m.unique_chatters},
            ${m.new_chatters}, ${m.repeated_messages}, ${m.avg_similarity}, ${m.emote_only}, ${m.source_id})
    ON CONFLICT (channel_id, bucket_start, source_id) DO UPDATE SET
      messages = EXCLUDED.messages, unique_chatters = EXCLUDED.unique_chatters, new_chatters = EXCLUDED.new_chatters,
      repeated_messages = EXCLUDED.repeated_messages, avg_similarity = EXCLUDED.avg_similarity, emote_only = EXCLUDED.emote_only`;
}

/** Bulk upsert of closed chat buckets (one statement per flush). */
export async function upsertChatMetrics(sql: AnySql, rows: ChatMetricRow[]): Promise<void> {
  if (!rows.length) return;
  const col = <K extends keyof ChatMetricRow>(k: K) => rows.map((r) => r[k]);
  await sql`
    INSERT INTO chat_metrics (channel_id, session_id, bucket_start, bucket_seconds, messages, unique_chatters, new_chatters,
                              repeated_messages, avg_similarity, emote_only, source_id)
    SELECT * FROM unnest(${col('channel_id')}::uuid[], ${col('session_id')}::uuid[], ${col('bucket_start')}::timestamptz[],
      ${col('bucket_seconds')}::int[], ${col('messages')}::int[], ${col('unique_chatters')}::int[], ${col('new_chatters')}::int[],
      ${col('repeated_messages')}::int[], ${col('avg_similarity')}::real[], ${col('emote_only')}::int[], ${col('source_id')}::text[])
    ON CONFLICT (channel_id, bucket_start, source_id) DO UPDATE SET
      messages = EXCLUDED.messages, unique_chatters = EXCLUDED.unique_chatters, new_chatters = EXCLUDED.new_chatters,
      repeated_messages = EXCLUDED.repeated_messages, avg_similarity = EXCLUDED.avg_similarity, emote_only = EXCLUDED.emote_only`;
}

export async function chatMetricsForSession(sql: AnySql, sessionId: string): Promise<ChatMetricRow[]> {
  return sql<
    ChatMetricRow[]
  >`SELECT * FROM chat_metrics WHERE session_id = ${sessionId} ORDER BY bucket_start`;
}

export async function chatMetricsRange(
  sql: AnySql,
  channelId: string,
  from: Date,
  to: Date,
): Promise<ChatMetricRow[]> {
  return sql<
    ChatMetricRow[]
  >`SELECT * FROM chat_metrics WHERE channel_id = ${channelId} AND bucket_start BETWEEN ${from} AND ${to} ORDER BY bucket_start`;
}

export interface StagedChatMessage {
  channelId: string;
  sessionId: string | null;
  sentAt: Date;
  senderHash: string;
  contentHash: string;
  shingles: number[];
  emoteOnly: boolean;
  sourceId: string;
}

export async function stageChatMessage(sql: AnySql, m: StagedChatMessage): Promise<void> {
  await sql`INSERT INTO chat_message_staging (channel_id, session_id, sent_at, sender_hash, content_hash, shingles, emote_only, source_id)
            VALUES (${m.channelId}, ${m.sessionId}, ${m.sentAt}, ${m.senderHash}, ${m.contentHash}, ${m.shingles}, ${m.emoteOnly}, ${m.sourceId})`;
}

/** Atomically removes and returns staged messages older than `before` (consumed by the collector's chat aggregator). */
export async function drainStagedChat(
  sql: AnySql,
  before: Date,
  limit = 20000,
): Promise<(StagedChatMessage & { id: string })[]> {
  const rows = await sql<
    {
      id: string;
      channel_id: string;
      session_id: string | null;
      sent_at: Date;
      sender_hash: string;
      content_hash: string;
      shingles: number[];
      emote_only: boolean;
      source_id: string;
    }[]
  >`
    DELETE FROM chat_message_staging WHERE id IN (
      SELECT id FROM chat_message_staging WHERE received_at < ${before} ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING *`;
  return rows.map((r) => ({
    id: r.id,
    channelId: r.channel_id,
    sessionId: r.session_id,
    sentAt: r.sent_at,
    senderHash: r.sender_hash,
    contentHash: r.content_hash,
    shingles: r.shingles,
    emoteOnly: r.emote_only,
    sourceId: r.source_id,
  }));
}

export interface EventRow {
  id: string;
  channel_id: string;
  session_id: string | null;
  occurred_at: Date;
  type: string;
  payload: Record<string, unknown>;
  source_id: string;
}

export async function insertEvent(
  sql: AnySql,
  e: {
    channelId: string;
    sessionId: string | null;
    occurredAt: Date;
    type: string;
    payload: Record<string, unknown>;
    sourceId: string;
    dedupeKey: string;
  },
): Promise<boolean> {
  const rows = await sql`
    INSERT INTO platform_events (channel_id, session_id, occurred_at, type, payload, source_id, dedupe_key)
    VALUES (${e.channelId}, ${e.sessionId}, ${e.occurredAt}, ${e.type}, ${sql.json(e.payload as never)}, ${e.sourceId}, ${e.dedupeKey})
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`;
  return rows.length > 0;
}

export async function eventsForSession(sql: AnySql, sessionId: string): Promise<EventRow[]> {
  return sql<EventRow[]>`SELECT * FROM platform_events WHERE session_id = ${sessionId} ORDER BY occurred_at`;
}

export async function eventsRange(
  sql: AnySql,
  channelId: string,
  from: Date,
  to: Date,
  limit = 500,
): Promise<EventRow[]> {
  return sql<
    EventRow[]
  >`SELECT * FROM platform_events WHERE channel_id = ${channelId} AND occurred_at BETWEEN ${from} AND ${to}
                         ORDER BY occurred_at DESC LIMIT ${limit}`;
}
