import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyKickWebhook, verifyTwitchEventSub } from '@chosview/platform-adapters';

describe('Twitch EventSub signature', () => {
  const secret = 'test-secret-1234567890';
  const body = '{"subscription":{"type":"stream.online"}}';
  const ts = new Date().toISOString();
  const id = 'msg-1';
  const sig =
    'sha256=' +
    createHmac('sha256', secret)
      .update(id + ts + body)
      .digest('hex');

  it('accepts a valid signature', () => {
    expect(verifyTwitchEventSub({ messageId: id, timestamp: ts, signature: sig }, body, secret).ok).toBe(
      true,
    );
  });
  it('rejects a tampered body', () => {
    expect(
      verifyTwitchEventSub({ messageId: id, timestamp: ts, signature: sig }, body + ' ', secret),
    ).toEqual({ ok: false, reason: 'signature mismatch' });
  });
  it('rejects a wrong secret and missing headers', () => {
    expect(
      verifyTwitchEventSub({ messageId: id, timestamp: ts, signature: sig }, body, 'other-secret-123').ok,
    ).toBe(false);
    expect(verifyTwitchEventSub({ messageId: null, timestamp: ts, signature: sig }, body, secret).ok).toBe(
      false,
    );
  });
  it('rejects replays older than 10 minutes', () => {
    const old = new Date(Date.now() - 11 * 60_000).toISOString();
    const s =
      'sha256=' +
      createHmac('sha256', secret)
        .update(id + old + body)
        .digest('hex');
    expect(verifyTwitchEventSub({ messageId: id, timestamp: old, signature: s }, body, secret)).toEqual({
      ok: false,
      reason: 'stale timestamp',
    });
  });
});

describe('Kick webhook RSA signature', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const body = '{"broadcaster":{"user_id":1},"is_live":true}';
  const ts = new Date().toISOString();
  const id = '01HXYZ';
  const signature = sign('sha256', Buffer.from(`${id}.${ts}.${body}`), privateKey).toString('base64');

  it('accepts a valid signature', () => {
    expect(verifyKickWebhook({ messageId: id, timestamp: ts, signature }, body, pem).ok).toBe(true);
  });
  it('rejects modified payloads and garbage keys', () => {
    expect(
      verifyKickWebhook({ messageId: id, timestamp: ts, signature }, body.replace('true', 'false'), pem).ok,
    ).toBe(false);
    expect(verifyKickWebhook({ messageId: id, timestamp: ts, signature }, body, 'not a key').ok).toBe(false);
  });
});
