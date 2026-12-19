import { randomBytes } from 'node:crypto';
import type { AnySql } from '../client.ts';

export interface ChatSalt {
  sessionId: string;
  channelId: string;
  /** Hex encoding of 32 random bytes; used as HMAC key for sender and message fingerprints. */
  salt: string;
}

/** Returns the session's chat salt, creating a random one on first use (race-safe). */
export async function getOrCreateChatSalt(
  sql: AnySql,
  sessionId: string,
  channelId: string,
): Promise<ChatSalt> {
  const [row] = await sql<{ salt: Buffer }[]>`
    WITH ins AS (
      INSERT INTO chat_session_salts (session_id, channel_id, salt) VALUES (${sessionId}, ${channelId}, ${randomBytes(32)})
      ON CONFLICT (session_id) DO NOTHING RETURNING salt
    )
    SELECT salt FROM ins UNION ALL SELECT salt FROM chat_session_salts WHERE session_id = ${sessionId} LIMIT 1`;
  return { sessionId, channelId, salt: Buffer.from(row!.salt).toString('hex') };
}

/** Salt of the channel's current live session (null when the channel is not live). */
export async function liveChatSalt(sql: AnySql, channelId: string): Promise<ChatSalt | null> {
  const [s] = await sql<
    { id: string }[]
  >`SELECT id FROM stream_sessions WHERE channel_id = ${channelId} AND status = 'live'`;
  return s ? getOrCreateChatSalt(sql, s.id, channelId) : null;
}

/** Crypto-shredding: once deleted, hashes derived from the salt can no longer be linked to anyone. */
export async function deleteChatSalt(sql: AnySql, sessionId: string): Promise<void> {
  await sql`DELETE FROM chat_session_salts WHERE session_id = ${sessionId}`;
}

/** Deletes salts of sessions that ended more than `graceSeconds` ago (covers collector restarts). */
export async function purgeEndedChatSalts(sql: AnySql, graceSeconds = 600): Promise<number> {
  const rows = await sql`
    DELETE FROM chat_session_salts c USING stream_sessions s
    WHERE s.id = c.session_id AND s.status = 'ended' AND s.ended_at < now() - make_interval(secs => ${graceSeconds})
    RETURNING c.session_id`;
  return rows.length;
}
