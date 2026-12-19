import type { AnySql } from '../client.ts';

// ---------------------------------------------------------------- shared platform rate budget

export interface BucketSpec {
  key: string;
  capacity: number;
  refillPerSecond: number;
}

export interface AcquireResult {
  granted: boolean;
  tokens: number;
  waitMs: number;
}

/**
 * Token bucket stored in Postgres so the web app and every collector replica share the single
 * per-client-id budget the platforms enforce. `reserve` keeps a fraction of capacity for
 * interactive (visitor) requests: background polling only proceeds while tokens > reserve.
 */
/** Creates the bucket or updates its capacity/refill (idempotent). */
export async function ensureBucket(sql: AnySql, spec: BucketSpec): Promise<void> {
  await sql`
    INSERT INTO rate_buckets (key, capacity, refill_per_s, tokens) VALUES (${spec.key}, ${spec.capacity}, ${spec.refillPerSecond}, ${spec.capacity})
    ON CONFLICT (key) DO UPDATE SET capacity = EXCLUDED.capacity, refill_per_s = EXCLUDED.refill_per_s
    WHERE rate_buckets.capacity <> EXCLUDED.capacity OR rate_buckets.refill_per_s <> EXCLUDED.refill_per_s`;
}

export async function acquireTokens(
  sql: AnySql,
  spec: BucketSpec,
  cost: number,
  reserve = 0,
): Promise<AcquireResult> {
  await ensureBucket(sql, spec);
  return takeTokens(sql, spec.key, cost, reserve);
}

/** Atomic token take from an existing bucket (one statement). Returns null-equivalent denial if the bucket is missing. */
export async function takeTokens(
  sql: AnySql,
  key: string,
  cost: number,
  reserve = 0,
): Promise<AcquireResult & { missing?: boolean }> {
  const [r] = await sql<{ granted: boolean; tokens: number; wait_ms: number }[]>`
    WITH cur AS (
      SELECT key, LEAST(capacity, tokens + refill_per_s * EXTRACT(EPOCH FROM (clock_timestamp() - updated_at))) AS t,
             blocked_until, refill_per_s
      FROM rate_buckets WHERE key = ${key} FOR UPDATE
    ), upd AS (
      UPDATE rate_buckets b SET
        tokens = CASE WHEN cur.t - ${cost}::float8 >= ${reserve}::float8 AND (cur.blocked_until IS NULL OR cur.blocked_until < clock_timestamp())
                      THEN cur.t - ${cost}::float8 ELSE cur.t END,
        updated_at = clock_timestamp()
      FROM cur WHERE b.key = cur.key
      RETURNING (cur.t - ${cost}::float8 >= ${reserve}::float8 AND (cur.blocked_until IS NULL OR cur.blocked_until < clock_timestamp())) AS granted,
                b.tokens::real AS tokens,
                GREATEST(
                  CEIL(1000 * GREATEST(0, ${cost}::float8 + ${reserve}::float8 - cur.t) / NULLIF(cur.refill_per_s, 0)),
                  COALESCE(CEIL(1000 * EXTRACT(EPOCH FROM (cur.blocked_until - clock_timestamp()))), 0)
                )::int AS wait_ms
    )
    SELECT * FROM upd`;
  if (!r) return { granted: false, tokens: 0, waitMs: 0, missing: true };
  return { granted: r.granted, tokens: r.tokens, waitMs: Math.max(0, r.wait_ms ?? 0) };
}

/** Sync the shared bucket with what the platform reports (Ratelimit-Remaining / Ratelimit-Reset). */
export async function syncBucket(
  sql: AnySql,
  key: string,
  remaining: number,
  resetAt: Date | null,
  blocked: boolean,
): Promise<void> {
  await sql`UPDATE rate_buckets SET tokens = LEAST(tokens, ${remaining}), updated_at = clock_timestamp(),
            blocked_until = CASE WHEN ${blocked} THEN ${resetAt ?? new Date(Date.now() + 60_000)} ELSE blocked_until END
            WHERE key = ${key}`;
}

export async function bucketStates(
  sql: AnySql,
): Promise<
  { key: string; capacity: number; tokens: number; refill_per_s: number; blocked_until: Date | null }[]
> {
  return sql`SELECT key, capacity, LEAST(capacity, tokens + refill_per_s * EXTRACT(EPOCH FROM (clock_timestamp() - updated_at)))::real AS tokens,
             refill_per_s, blocked_until FROM rate_buckets ORDER BY key`;
}

// ---------------------------------------------------------------- abuse protection (fixed window)

export async function hitCounter(
  sql: AnySql,
  key: string,
  windowSeconds: number,
  limit: number,
): Promise<{ allowed: boolean; count: number; resetAt: Date }> {
  const windowStart = new Date(Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds * 1000);
  const [r] = await sql<{ count: number }[]>`
    INSERT INTO request_counters (key, window_start, count) VALUES (${key}, ${windowStart}, 1)
    ON CONFLICT (key, window_start) DO UPDATE SET count = request_counters.count + 1
    RETURNING count`;
  return {
    allowed: r!.count <= limit,
    count: r!.count,
    resetAt: new Date(windowStart.getTime() + windowSeconds * 1000),
  };
}

// ---------------------------------------------------------------- cache

export async function cacheGet<T>(sql: AnySql, key: string): Promise<T | null> {
  const [r] = await sql<
    { value: T }[]
  >`SELECT value FROM api_cache WHERE key = ${key} AND expires_at > now()`;
  return r?.value ?? null;
}

export async function cacheSet(sql: AnySql, key: string, value: unknown, ttlSeconds: number): Promise<void> {
  await sql`INSERT INTO api_cache (key, value, expires_at) VALUES (${key}, ${sql.json(value as never)}, now() + make_interval(secs => ${ttlSeconds}))
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at`;
}

// ---------------------------------------------------------------- settings

export const DEFAULT_SETTINGS = {
  'monitoring.max_active_jobs': 200,
  'monitoring.visitor_requests_per_hour': 10,
  'monitoring.default_live_interval_s': 60,
  'monitoring.default_offline_interval_s': 180,
  'retention.raw_samples_days': 400,
  'retention.chat_metrics_days': 400,
  'retention.archive_before_delete': true,
  'analysis.live_interval_minutes': 15,
  'alerts.significant_min_confidence': 0.6,
  'experimental.twitch_anonymous_irc': false,
} as const;
export type SettingKey = keyof typeof DEFAULT_SETTINGS;
export type SettingsMap = {
  [K in SettingKey]: (typeof DEFAULT_SETTINGS)[K] extends boolean ? boolean : number;
};

export async function getSettings(sql: AnySql): Promise<SettingsMap> {
  const rows = await sql<{ key: string; value: unknown }[]>`SELECT key, value FROM app_settings`;
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) out[r.key] = r.value;
  return out as SettingsMap;
}

export async function setSetting(
  sql: AnySql,
  key: SettingKey,
  value: number | boolean,
  actor: string,
): Promise<void> {
  await sql`INSERT INTO app_settings (key, value, updated_by) VALUES (${key}, ${sql.json(value as never)}, ${actor})
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`;
}

// ---------------------------------------------------------------- heartbeats, audit, sources

export async function heartbeat(
  sql: AnySql,
  service: string,
  instance: string,
  startedAt: Date,
  info: Record<string, unknown>,
): Promise<void> {
  await sql`INSERT INTO service_heartbeats (service, instance, started_at, last_seen, info) VALUES (${service}, ${instance}, ${startedAt}, now(), ${sql.json(info as never)})
            ON CONFLICT (service, instance) DO UPDATE SET last_seen = now(), info = EXCLUDED.info, started_at = EXCLUDED.started_at`;
}

export async function listHeartbeats(
  sql: AnySql,
): Promise<
  { service: string; instance: string; started_at: Date; last_seen: Date; info: Record<string, unknown> }[]
> {
  return sql`SELECT * FROM service_heartbeats WHERE last_seen > now() - interval '1 day' ORDER BY service, last_seen DESC`;
}

export async function audit(
  sql: AnySql,
  entry: {
    actor: string;
    action: string;
    target?: string | null;
    details?: Record<string, unknown>;
    ipHash?: string | null;
  },
): Promise<void> {
  await sql`INSERT INTO audit_logs (actor, action, target, details, ip_hash)
            VALUES (${entry.actor}, ${entry.action}, ${entry.target ?? null}, ${sql.json((entry.details ?? {}) as never)}, ${entry.ipHash ?? null})`;
}

export async function listAudit(
  sql: AnySql,
  limit = 100,
): Promise<
  {
    id: string;
    at: Date;
    actor: string;
    action: string;
    target: string | null;
    details: Record<string, unknown>;
  }[]
> {
  return sql`SELECT id, at, actor, action, target, details FROM audit_logs ORDER BY at DESC LIMIT ${limit}`;
}

export interface DataSourceRow {
  id: string;
  platform_id: string | null;
  name: string;
  kind: string;
  http_method: string | null;
  endpoint: string | null;
  auth: string | null;
  refresh_hint_seconds: number | null;
  reliability: string | null;
  limitations: string | null;
  terms_notes: string | null;
  enabled: boolean;
  experimental: boolean;
  last_success_at: Date | null;
  last_error_at: Date | null;
  last_error: string | null;
  consecutive_failures: number;
  request_count: string;
  avg_latency_ms: number | null;
}

export async function listDataSources(sql: AnySql): Promise<DataSourceRow[]> {
  return sql<DataSourceRow[]>`SELECT * FROM data_sources ORDER BY platform_id NULLS LAST, experimental, id`;
}

export async function recordSourceResult(
  sql: AnySql,
  sourceId: string,
  ok: boolean,
  latencyMs: number,
  error?: string,
): Promise<void> {
  if (ok) {
    await sql`UPDATE data_sources SET last_success_at = now(), consecutive_failures = 0, request_count = request_count + 1,
              avg_latency_ms = CASE WHEN avg_latency_ms IS NULL THEN ${latencyMs} ELSE avg_latency_ms * 0.9 + ${latencyMs} * 0.1 END
              WHERE id = ${sourceId}`;
  } else {
    await sql`UPDATE data_sources SET last_error_at = now(), last_error = ${(error ?? 'error').slice(0, 300)},
              consecutive_failures = consecutive_failures + 1, request_count = request_count + 1 WHERE id = ${sourceId}`;
  }
}

export async function setSourceEnabled(sql: AnySql, sourceId: string, enabled: boolean): Promise<void> {
  await sql`UPDATE data_sources SET enabled = ${enabled}, updated_at = now() WHERE id = ${sourceId}`;
}

export async function isSourceEnabled(sql: AnySql, sourceId: string): Promise<boolean> {
  const [r] = await sql<{ enabled: boolean }[]>`SELECT enabled FROM data_sources WHERE id = ${sourceId}`;
  return r?.enabled ?? false;
}

/** Replay protection for webhooks; returns false when the message id was already processed. */
export async function claimWebhookMessage(
  sql: AnySql,
  platform: string,
  messageId: string,
): Promise<boolean> {
  const rows =
    await sql`INSERT INTO webhook_receipts (platform_id, message_id) VALUES (${platform}, ${messageId})
                         ON CONFLICT DO NOTHING RETURNING message_id`;
  return rows.length > 0;
}

export async function upsertEventSubscription(
  sql: AnySql,
  s: { id: string; platform: string; channelId: string; type: string; status: string },
): Promise<void> {
  await sql`INSERT INTO eventsub_subscriptions (id, platform_id, channel_id, type, status) VALUES (${s.id}, ${s.platform}, ${s.channelId}, ${s.type}, ${s.status})
            ON CONFLICT (platform_id, channel_id, type) DO UPDATE SET id = EXCLUDED.id, status = EXCLUDED.status`;
}

export async function eventSubscriptionsFor(
  sql: AnySql,
  channelId: string,
): Promise<{ id: string; type: string; status: string }[]> {
  return sql`SELECT id, type, status FROM eventsub_subscriptions WHERE channel_id = ${channelId}`;
}

/** Active subscriptions of many channels in one query: channel id → set of event types. */
export async function eventSubscriptionsByChannel(
  sql: AnySql,
  channelIds: string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (!channelIds.length) return out;
  const rows = await sql<{ channel_id: string; type: string }[]>`
    SELECT channel_id, type FROM eventsub_subscriptions
    WHERE channel_id = ANY(${channelIds}::uuid[]) AND status <> 'revoked'`;
  for (const r of rows) {
    const set = out.get(r.channel_id) ?? new Set<string>();
    set.add(r.type);
    out.set(r.channel_id, set);
  }
  return out;
}

export async function markEventSubscription(sql: AnySql, id: string, status: string): Promise<void> {
  await sql`UPDATE eventsub_subscriptions SET status = ${status} WHERE id = ${id}`;
}
