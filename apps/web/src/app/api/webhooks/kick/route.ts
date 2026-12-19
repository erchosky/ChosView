import { NextResponse } from 'next/server';
import {
  claimWebhookMessage,
  getChannelByPlatformId,
  getJobForChannel,
  getLiveSession,
  insertEvent,
  type ChatSalt,
  liveChatSalt,
  stageChatMessage,
  triggerJobNow,
} from '@chosview/database';
import { KickAdapter, fingerprint, hashSender, verifyKickWebhook } from '@chosview/platform-adapters';
import { db } from '@/lib/server/db';
import { env } from '@/lib/server/env';
import { adapter } from '@/lib/server/platforms';

export const dynamic = 'force-dynamic';

const g = globalThis as unknown as {
  __kickKey?: { pem: string; at: number };
  __kickSalts?: Map<string, { value: ChatSalt | null; at: number }>;
};

/** Live-session salt per channel, cached briefly so a busy chat does not hit the DB per message. */
async function sessionSalt(channelId: string): Promise<ChatSalt | null> {
  g.__kickSalts ??= new Map();
  const hit = g.__kickSalts.get(channelId);
  if (hit && Date.now() - hit.at < 15_000) return hit.value;
  const value = await liveChatSalt(db(), channelId);
  g.__kickSalts.set(channelId, { value, at: Date.now() });
  return value;
}

async function publicKey(force = false): Promise<string | null> {
  if (!force && g.__kickKey && Date.now() - g.__kickKey.at < 3600_000) return g.__kickKey.pem;
  const a = adapter('kick');
  if (!(a instanceof KickAdapter)) return null;
  const pem = await a.publicKey();
  g.__kickKey = { pem, at: Date.now() };
  return pem;
}

/** Kick webhooks: RSA-SHA256 verified with Kick's published key (refetched once on failure: the key can rotate). */
export async function POST(req: Request) {
  if (!env.kickWebhooks) return new NextResponse(null, { status: 404 });
  const raw = await req.text();
  if (raw.length > 1_000_000) return new NextResponse(null, { status: 413 });
  const h = req.headers;
  const headers = {
    messageId: h.get('kick-event-message-id'),
    timestamp: h.get('kick-event-message-timestamp'),
    signature: h.get('kick-event-signature'),
  };
  let key = await publicKey().catch(() => null);
  if (!key) return new NextResponse(null, { status: 503 });
  let check = verifyKickWebhook(headers, raw, key);
  if (!check.ok && check.reason === 'signature mismatch') {
    key = await publicKey(true).catch(() => null);
    if (key) check = verifyKickWebhook(headers, raw, key);
  }
  if (!check.ok) return new NextResponse(null, { status: 403 });
  const sql = db();
  if (!(await claimWebhookMessage(sql, 'kick', headers.messageId!)))
    return new NextResponse(null, { status: 200 });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const type = h.get('kick-event-type');
  const broadcaster = body.broadcaster as { user_id?: number } | undefined;
  if (!broadcaster?.user_id) return new NextResponse(null, { status: 200 });
  const channel = await getChannelByPlatformId(sql, 'kick', String(broadcaster.user_id));
  if (!channel) return new NextResponse(null, { status: 200 });

  if (type === 'livestream.status.updated') {
    const live = await getLiveSession(sql, channel.id);
    await insertEvent(sql, {
      channelId: channel.id,
      sessionId: live?.id ?? null,
      occurredAt: new Date(headers.timestamp!),
      type: body.is_live ? 'stream.online' : 'stream.offline',
      payload: { title: (body.title as string | undefined) ?? null, via: 'webhook' },
      sourceId: 'kick.webhook.events',
      dedupeKey: `kick:${headers.messageId}`,
    });
    await triggerJobNow(sql, channel.id);
  } else if (type === 'chat.message.sent') {
    const job = await getJobForChannel(sql, channel.id);
    if (!job?.chat_enabled || job.status !== 'active') return new NextResponse(null, { status: 200 });
    const sender = body.sender as { user_id?: number } | undefined;
    const content = typeof body.content === 'string' ? body.content.slice(0, 2000) : '';
    if (!sender?.user_id) return new NextResponse(null, { status: 200 });
    // Pseudonymise with the live session's random salt; chat outside a live session is discarded.
    const salt = await sessionSalt(channel.id);
    if (!salt) return new NextResponse(null, { status: 200 });
    const fp = fingerprint(salt.salt, content);
    const created = new Date(String(body.created_at ?? headers.timestamp));
    // Only salted hashes are staged; text and sender id are discarded here.
    await stageChatMessage(sql, {
      channelId: channel.id,
      sessionId: salt.sessionId,
      sentAt: Number.isFinite(created.getTime()) ? created : new Date(),
      senderHash: hashSender(salt.salt, 'kick', String(sender.user_id)),
      contentHash: fp.contentHash,
      shingles: fp.shingles,
      emoteOnly: content.replace(/\[emote:\d+:[^\]]*\]/g, '').trim() === '' && content.length > 0,
      sourceId: 'kick.webhook.events',
    });
  }
  return new NextResponse(null, { status: 200 });
}
