import { describe, expect, it } from 'vitest';
import {
  ChatAggregator,
  fingerprint,
  hashSender,
  minhashSimilarity,
  parseIrcLine,
  twitchEmoteOnly,
} from '@chosview/platform-adapters';

const SALT = 'unit-test-salt-0123456789';

describe('privacy-preserving chat aggregation', () => {
  it('hashes senders and messages with a salt (no raw identifiers)', () => {
    const a = hashSender(SALT, 'twitch', '12345');
    expect(a).not.toContain('12345');
    expect(hashSender('other-salt-xxxxxxxxxx', 'twitch', '12345')).not.toBe(a);
    const fp = fingerprint(SALT, 'Hola a todos!!!!');
    expect(fp.contentHash).toHaveLength(24);
    expect(fp.shingles).toHaveLength(16);
    expect(JSON.stringify(fp)).not.toContain('Hola');
  });

  it('measures similarity without text', () => {
    const a = fingerprint(SALT, 'buenas tardes a todos');
    const b = fingerprint(SALT, 'buenas tardes a todos!');
    const c = fingerprint(SALT, 'qué juego tan raro');
    expect(minhashSimilarity(a.shingles, b.shingles)).toBeGreaterThan(0.5);
    expect(minhashSimilarity(a.shingles, c.shingles)).toBeLessThan(0.3);
  });

  it('aggregates per-minute buckets with unique, new and repeated counts', () => {
    const agg = new ChatAggregator(60);
    const t0 = Date.UTC(2026, 0, 1, 12, 0, 5);
    const msg = (sender: string, text: string, dt: number) => {
      const fp = fingerprint(SALT, text);
      agg.ingest({
        channelKey: 'ch',
        senderHash: hashSender(SALT, 'twitch', sender),
        contentHash: fp.contentHash,
        shingles: fp.shingles,
        sentAt: new Date(t0 + dt),
        emoteOnly: false,
      });
    };
    msg('a', 'hola', 0);
    msg('b', 'hola', 1000);
    msg('a', 'qué tal', 2000);
    msg('c', 'otra cosa', 61_000);
    expect(agg.flush(new Date(t0 + 30_000))).toHaveLength(0); // bucket still open
    const out = agg
      .flush(new Date(t0 + 200_000))
      .sort((x, y) => x.bucketStart.getTime() - y.bucketStart.getTime());
    expect(out[0]).toMatchObject({ messages: 3, uniqueChatters: 2, newChatters: 2, repeatedMessages: 1 });
    expect(out[1]).toMatchObject({ messages: 1, uniqueChatters: 1, newChatters: 1 });
    expect(JSON.stringify(out)).not.toMatch(/hola|qué tal/);
  });

  it('detects emote-only Twitch messages from the emotes tag', () => {
    expect(twitchEmoteOnly('Kappa Kappa', '25:0-4,6-10')).toBe(true);
    expect(twitchEmoteOnly('Kappa hola', '25:0-4')).toBe(false);
    expect(twitchEmoteOnly('hola', undefined)).toBe(false);
  });
});

describe('IRC parser', () => {
  it('parses tagged PRIVMSG', () => {
    const m = parseIrcLine(
      '@badge-info=;display-name=Foo;emotes=;room-id=1234;tmi-sent-ts=1700000000000;user-id=42 :foo!foo@foo.tmi.twitch.tv PRIVMSG #chan :hola mundo\r\n',
    );
    expect(m).toMatchObject({ command: 'PRIVMSG', params: ['#chan', 'hola mundo'] });
    expect(m?.tags['user-id']).toBe('42');
    expect(m?.tags['display-name']).toBe('Foo');
  });
  it('parses PING and escaped tag values', () => {
    expect(parseIrcLine('PING :tmi.twitch.tv')).toMatchObject({ command: 'PING', params: ['tmi.twitch.tv'] });
    expect(parseIrcLine('@msg=a\\sb\\:c :x NOTICE #c :t')?.tags.msg).toBe('a b;c');
  });
  it('ignores empty lines', () => {
    expect(parseIrcLine('')).toBeNull();
  });
});

describe('session end in the aggregator', () => {
  it('keeps unflushed buckets after resetSession (last minute is not lost) and then releases state', () => {
    const agg = new ChatAggregator(60);
    const t0 = Date.UTC(2026, 0, 1, 12, 0, 10);
    const fp = fingerprint(SALT, 'hola');
    agg.ingest({
      channelKey: 'ch|s1',
      senderHash: 'a',
      contentHash: fp.contentHash,
      shingles: fp.shingles,
      sentAt: new Date(t0),
      emoteOnly: false,
    });
    agg.resetSession('ch|s1');
    expect(agg.channelsTracked()).toBe(1);
    const out = agg.flush(new Date(t0 + 120_000));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ channelKey: 'ch|s1', messages: 1 });
    expect(agg.channelsTracked()).toBe(0);
  });

  it('different session salts make the same sender unlinkable', () => {
    expect(hashSender('salt-of-session-one-xxxx', 'twitch', '42')).not.toBe(
      hashSender('salt-of-session-two-xxxx', 'twitch', '42'),
    );
  });
});
