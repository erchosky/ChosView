import { createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';

export interface WebhookCheck {
  ok: boolean;
  reason?: string;
}

const MAX_AGE_MS = 10 * 60 * 1000;

function fresh(timestamp: string, now: number): boolean {
  const t = Date.parse(timestamp);
  return Number.isFinite(t) && Math.abs(now - t) <= MAX_AGE_MS;
}

/**
 * Twitch EventSub: HMAC-SHA256(secret, message_id + timestamp + raw_body), header value "sha256=<hex>".
 * Constant-time comparison; messages older than 10 minutes are rejected (replay protection).
 */
export function verifyTwitchEventSub(
  headers: { messageId: string | null; timestamp: string | null; signature: string | null },
  rawBody: string,
  secret: string,
  now = Date.now(),
): WebhookCheck {
  const { messageId, timestamp, signature } = headers;
  if (!messageId || !timestamp || !signature) return { ok: false, reason: 'missing signature headers' };
  if (!fresh(timestamp, now)) return { ok: false, reason: 'stale timestamp' };
  const expected =
    'sha256=' +
    createHmac('sha256', secret)
      .update(messageId + timestamp + rawBody)
      .digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: 'signature mismatch' };
  return { ok: true };
}

/**
 * Kick webhooks: RSA PKCS#1 v1.5 + SHA-256 over `${messageId}.${timestamp}.${rawBody}`,
 * signature base64 in Kick-Event-Signature, key from GET /public/v1/public-key.
 */
export function verifyKickWebhook(
  headers: { messageId: string | null; timestamp: string | null; signature: string | null },
  rawBody: string,
  publicKeyPem: string,
  now = Date.now(),
): WebhookCheck {
  const { messageId, timestamp, signature } = headers;
  if (!messageId || !timestamp || !signature) return { ok: false, reason: 'missing signature headers' };
  if (!fresh(timestamp, now)) return { ok: false, reason: 'stale timestamp' };
  try {
    const key = createPublicKey(publicKeyPem);
    const ok = verify(
      'sha256',
      Buffer.from(`${messageId}.${timestamp}.${rawBody}`),
      key,
      Buffer.from(signature, 'base64'),
    );
    return ok ? { ok: true } : { ok: false, reason: 'signature mismatch' };
  } catch {
    return { ok: false, reason: 'invalid key or signature encoding' };
  }
}
