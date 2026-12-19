import { NextResponse } from 'next/server';
import {
  claimWebhookMessage,
  getChannelByPlatformId,
  getLiveSession,
  insertEvent,
  markEventSubscription,
  triggerJobNow,
} from '@chosview/database';
import { verifyTwitchEventSub } from '@chosview/platform-adapters';
import { db } from '@/lib/server/db';
import { env } from '@/lib/server/env';

export const dynamic = 'force-dynamic';

interface Notification {
  subscription: { id: string; type: string };
  event?: Record<string, string | number>;
  challenge?: string;
}

/** Twitch EventSub webhook: HMAC-verified, replay-protected, deduplicated by message id. */
export async function POST(req: Request) {
  if (!env.twitchEventSubSecret) return new NextResponse(null, { status: 404 });
  const raw = await req.text();
  if (raw.length > 1_000_000) return new NextResponse(null, { status: 413 });
  const h = req.headers;
  const check = verifyTwitchEventSub(
    {
      messageId: h.get('twitch-eventsub-message-id'),
      timestamp: h.get('twitch-eventsub-message-timestamp'),
      signature: h.get('twitch-eventsub-message-signature'),
    },
    raw,
    env.twitchEventSubSecret,
  );
  if (!check.ok) return new NextResponse(null, { status: 403 });
  let body: Notification;
  try {
    body = JSON.parse(raw) as Notification;
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const type = h.get('twitch-eventsub-message-type');
  if (type === 'webhook_callback_verification' && typeof body.challenge === 'string') {
    return new NextResponse(body.challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  const sql = db();
  if (!(await claimWebhookMessage(sql, 'twitch', h.get('twitch-eventsub-message-id')!)))
    return new NextResponse(null, { status: 204 });
  if (type === 'revocation') {
    await markEventSubscription(sql, body.subscription.id, 'revoked');
    return new NextResponse(null, { status: 204 });
  }
  if (type !== 'notification' || !body.event) return new NextResponse(null, { status: 204 });
  const ev = body.event;
  const subType = body.subscription.type;
  const broadcasterId = String(
    subType === 'channel.raid' ? ev.to_broadcaster_user_id : ev.broadcaster_user_id,
  );
  const channel = await getChannelByPlatformId(sql, 'twitch', broadcasterId);
  if (!channel) return new NextResponse(null, { status: 204 });
  const live = await getLiveSession(sql, channel.id);
  const occurredAt = new Date(String(ev.started_at ?? h.get('twitch-eventsub-message-timestamp')));
  const mapped = subType === 'channel.raid' ? 'raid.incoming' : subType;
  await insertEvent(sql, {
    channelId: channel.id,
    sessionId: live?.id ?? null,
    occurredAt: Number.isFinite(occurredAt.getTime()) ? occurredAt : new Date(),
    type: mapped,
    payload:
      subType === 'channel.raid'
        ? { from: ev.from_broadcaster_user_login, viewers: ev.viewers }
        : { kind: ev.type ?? null },
    sourceId: 'twitch.eventsub.webhook',
    dedupeKey: `twitch:${h.get('twitch-eventsub-message-id')}`,
  });
  // Sample immediately: the event tells us something changed.
  await triggerJobNow(sql, channel.id);
  return new NextResponse(null, { status: 204 });
}
