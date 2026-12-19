import { isUuid } from './channels.ts';
import type { AnySql } from '../client.ts';

export interface AlertRow {
  id: string;
  channel_id: string | null;
  type: 'stream.online' | 'stream.offline' | 'anomaly.significant' | 'source.degraded';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  body: string;
  ref: Record<string, unknown>;
  created_at: Date;
  acknowledged_at: Date | null;
  delivered_at: Date | null;
}

/** Creates an alert once per dedupe key and notifies listeners (SSE) via LISTEN/NOTIFY. */
export async function createAlert(
  sql: AnySql,
  a: {
    channelId: string | null;
    type: AlertRow['type'];
    severity: AlertRow['severity'];
    title: string;
    body: string;
    ref: Record<string, unknown>;
    dedupeKey: string;
  },
): Promise<AlertRow | null> {
  const [row] = await sql<AlertRow[]>`
    INSERT INTO alerts (channel_id, type, severity, title, body, ref, dedupe_key)
    VALUES (${a.channelId}, ${a.type}, ${a.severity}, ${a.title}, ${a.body}, ${sql.json(a.ref as never)}, ${a.dedupeKey})
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING *`;
  if (row) await sql`SELECT pg_notify('chosview_alerts', ${row.id})`;
  return row ?? null;
}

export async function listAlerts(
  sql: AnySql,
  opts: { limit: number; unacknowledgedOnly: boolean; type?: string | null },
): Promise<(AlertRow & { login: string | null; platform_id: string | null; display_name: string | null })[]> {
  return sql`
    SELECT a.*, c.login, c.platform_id, c.display_name FROM alerts a LEFT JOIN channels c ON c.id = a.channel_id
    WHERE (NOT ${opts.unacknowledgedOnly} OR a.acknowledged_at IS NULL)
      AND (${opts.type ?? null}::text IS NULL OR a.type = ${opts.type ?? null})
    ORDER BY a.created_at DESC LIMIT ${opts.limit}`;
}

export async function getAlert(sql: AnySql, id: string): Promise<AlertRow | null> {
  if (!isUuid(id)) return null;
  const [r] = await sql<AlertRow[]>`SELECT * FROM alerts WHERE id = ${id}`;
  return r ?? null;
}

export async function acknowledgeAlert(sql: AnySql, id: string): Promise<boolean> {
  const rows =
    await sql`UPDATE alerts SET acknowledged_at = now() WHERE id = ${id} AND acknowledged_at IS NULL RETURNING id`;
  return rows.length > 0;
}

export async function markAlertDelivered(sql: AnySql, id: string): Promise<void> {
  await sql`UPDATE alerts SET delivered_at = now() WHERE id = ${id}`;
}

export async function undeliveredAlerts(sql: AnySql, limit = 20): Promise<AlertRow[]> {
  return sql<
    AlertRow[]
  >`SELECT * FROM alerts WHERE delivered_at IS NULL AND created_at > now() - interval '1 hour' ORDER BY created_at LIMIT ${limit}`;
}

// ---------------------------------------------------------------- watchlist

export async function addToWatchlist(
  sql: AnySql,
  channelId: string,
  notifyLive = true,
  notifyAnomaly = true,
): Promise<void> {
  await sql`INSERT INTO watchlist_entries (channel_id, notify_live, notify_anomaly) VALUES (${channelId}, ${notifyLive}, ${notifyAnomaly})
            ON CONFLICT (channel_id) DO UPDATE SET notify_live = EXCLUDED.notify_live, notify_anomaly = EXCLUDED.notify_anomaly`;
}

export async function removeFromWatchlist(sql: AnySql, channelId: string): Promise<void> {
  await sql`DELETE FROM watchlist_entries WHERE channel_id = ${channelId}`;
}

export async function getWatchEntry(
  sql: AnySql,
  channelId: string,
): Promise<{ notify_live: boolean; notify_anomaly: boolean } | null> {
  const [r] = await sql<
    { notify_live: boolean; notify_anomaly: boolean }[]
  >`SELECT notify_live, notify_anomaly FROM watchlist_entries WHERE channel_id = ${channelId}`;
  return r ?? null;
}

// ---------------------------------------------------------------- operators & sessions

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  role: 'admin' | 'analyst';
}

export async function findUser(sql: AnySql, username: string): Promise<UserRow | null> {
  const [u] = await sql<
    UserRow[]
  >`SELECT id, username, password_hash, role FROM users WHERE lower(username) = lower(${username})`;
  return u ?? null;
}

export async function upsertUser(
  sql: AnySql,
  username: string,
  passwordHash: string,
  role: UserRow['role'],
): Promise<UserRow> {
  const [u] = await sql<UserRow[]>`
    INSERT INTO users (username, password_hash, role) VALUES (${username}, ${passwordHash}, ${role})
    ON CONFLICT (lower(username)) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role
    RETURNING id, username, password_hash, role`;
  return u!;
}

export async function createUserSession(
  sql: AnySql,
  s: {
    idHash: string;
    userId: string;
    csrfToken: string;
    ttlSeconds: number;
    ipHash: string | null;
    userAgent: string | null;
  },
): Promise<void> {
  await sql`INSERT INTO user_sessions (id_hash, user_id, csrf_token, expires_at, ip_hash, user_agent)
            VALUES (${s.idHash}, ${s.userId}, ${s.csrfToken}, now() + make_interval(secs => ${s.ttlSeconds}), ${s.ipHash}, ${s.userAgent?.slice(0, 200) ?? null})`;
  await sql`UPDATE users SET last_login_at = now() WHERE id = ${s.userId}`;
}

export async function getUserSession(
  sql: AnySql,
  idHash: string,
): Promise<{
  user_id: string;
  username: string;
  role: UserRow['role'];
  csrf_token: string;
  expires_at: Date;
} | null> {
  const [r] = await sql<
    { user_id: string; username: string; role: UserRow['role']; csrf_token: string; expires_at: Date }[]
  >`
    SELECT s.user_id, u.username, u.role, s.csrf_token, s.expires_at FROM user_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id_hash = ${idHash} AND s.expires_at > now()`;
  return r ?? null;
}

export async function deleteUserSession(sql: AnySql, idHash: string): Promise<void> {
  await sql`DELETE FROM user_sessions WHERE id_hash = ${idHash}`;
}

// ---------------------------------------------------------------- reports

export async function recordReport(
  sql: AnySql,
  r: {
    channelId: string;
    sessionId: string | null;
    format: string;
    from: Date;
    to: Date;
    algorithmVersion: string | null;
    runId: string | null;
    inputHash: string;
    contentHash: string;
    byteSize: number;
  },
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO reports (channel_id, session_id, format, period_start, period_end, algorithm_version, run_id, input_hash, content_hash, byte_size)
    VALUES (${r.channelId}, ${r.sessionId}, ${r.format}, ${r.from}, ${r.to}, ${r.algorithmVersion}, ${r.runId}, ${r.inputHash}, ${r.contentHash}, ${r.byteSize})
    RETURNING id`;
  return row!.id;
}

export async function listReports(
  sql: AnySql,
  limit = 100,
): Promise<
  {
    id: string;
    channel_id: string;
    login: string;
    platform_id: string;
    format: string;
    period_start: Date;
    period_end: Date;
    algorithm_version: string | null;
    input_hash: string;
    content_hash: string;
    byte_size: number;
    created_at: Date;
    session_id: string | null;
  }[]
> {
  return sql`SELECT r.*, c.login, c.platform_id FROM reports r JOIN channels c ON c.id = r.channel_id ORDER BY r.created_at DESC LIMIT ${limit}`;
}
