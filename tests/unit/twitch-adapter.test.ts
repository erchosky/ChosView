import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type FetchLike,
  InMemoryBudget,
  PlatformError,
  TwitchAdapter,
  parseTwitchDuration,
  requestJson,
} from '@chosview/platform-adapters';
import { fakeFetch, json, noBudget } from './helpers';

const cfg = { clientId: 'cid', clientSecret: 'secret' };
const token = () => json({ access_token: 'tok-1', expires_in: 5000000, token_type: 'bearer' });
const stream = (id: string, viewers = 100) => ({
  id: `s${id}`,
  user_id: id,
  user_login: `u${id}`,
  user_name: `U${id}`,
  game_id: '1',
  game_name: 'Game',
  type: 'live',
  title: 't',
  viewer_count: viewers,
  started_at: '2026-12-18T10:00:00Z',
  language: 'es',
  thumbnail_url: 'x_{width}x{height}.jpg',
  tags: [],
});

describe('TwitchAdapter', () => {
  beforeEach(() => (noBudget.reports.length = 0));

  it('refuses to call the API without credentials', async () => {
    const f = fakeFetch([]);
    const a = new TwitchAdapter(
      { clientId: undefined, clientSecret: undefined },
      noBudget,
      undefined,
      f.fetch,
    );
    await expect(a.getLiveStatus(['1'])).rejects.toMatchObject({ code: 'not_configured' });
    expect(f.calls).toHaveLength(0);
  });

  it('gets one app token, reuses it and sends Client-Id + Bearer', async () => {
    const f = fakeFetch([
      [/id\.twitch\.tv\/oauth2\/token/, token],
      [
        /helix\/streams/,
        () =>
          json({ data: [stream('1')], pagination: {} }, 200, {
            'ratelimit-remaining': '799',
            'ratelimit-reset': '1999999999',
          }),
      ],
    ]);
    const a = new TwitchAdapter(cfg, noBudget, undefined, f.fetch);
    await a.getLiveStatus(['1']);
    await a.getLiveStatus(['1']);
    expect(f.calls.filter((c) => c.url.includes('oauth2/token'))).toHaveLength(1);
    const h = f.calls[1]!.init!.headers as Record<string, string>;
    expect(h['Client-Id']).toBe('cid');
    expect(h.Authorization).toBe('Bearer tok-1');
    expect(noBudget.reports.at(-1)).toMatchObject({ remaining: 799, limited: false });
  });

  it('batches live status requests in groups of 100 ids', async () => {
    const f = fakeFetch([
      [/oauth2\/token/, token],
      [
        /helix\/streams/,
        (u) =>
          json({
            data: u.searchParams
              .getAll('user_id')
              .slice(0, 2)
              .map((id) => stream(id)),
            pagination: {},
          }),
      ],
    ]);
    const a = new TwitchAdapter(cfg, noBudget, undefined, f.fetch);
    const ids = Array.from({ length: 250 }, (_, i) => String(i + 1));
    const r = await a.getLiveStatus(ids);
    const calls = f.calls.filter((c) => c.url.includes('/streams'));
    expect(calls).toHaveLength(3);
    expect(new URL(calls[0]!.url).searchParams.getAll('user_id')).toHaveLength(100);
    expect(r.value.size).toBe(6);
    expect(r.value.get('1')?.thumbnailUrl).toBe('x_440x248.jpg');
  });

  it('refreshes the token once on 401 and retries', async () => {
    const f = fakeFetch([
      [
        /oauth2\/token/,
        (_u, _i, n) => json({ access_token: `tok-${n}`, expires_in: 5000, token_type: 'bearer' }),
      ],
      [
        /helix\/users/,
        (_u, init, n) =>
          n === 1 ? json({ status: 401, message: 'Invalid OAuth token' }, 401) : json({ data: [] }),
      ],
    ]);
    const a = new TwitchAdapter(cfg, noBudget, undefined, f.fetch);
    await expect(a.getChannelsByLogin(['someone'])).resolves.toEqual([]);
    expect(f.calls.filter((c) => c.url.includes('oauth2/token'))).toHaveLength(2);
  });

  it('maps 429 to rate_limited with retry hint and blocks the budget', async () => {
    const reset = Math.floor(Date.now() / 1000) + 30;
    const f = fakeFetch([
      [/oauth2\/token/, token],
      [
        /helix\/streams/,
        () => json({ message: 'Too Many Requests' }, 429, { 'ratelimit-reset': String(reset) }),
      ],
    ]);
    const a = new TwitchAdapter(cfg, noBudget, undefined, f.fetch);
    const err = await a.getLiveStatus(['1']).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlatformError);
    expect((err as PlatformError).code).toBe('rate_limited');
    expect((err as PlatformError).retryAfterMs).toBeGreaterThan(20_000);
    expect(noBudget.reports.at(-1)).toMatchObject({ limited: true });
  });

  it('rejects unexpected response shapes instead of inventing values', async () => {
    const f = fakeFetch([
      [/oauth2\/token/, token],
      [/helix\/streams/, () => json({ data: [{ user_id: '1', viewer_count: 'lots' }] })],
    ]);
    const a = new TwitchAdapter(cfg, noBudget, undefined, f.fetch);
    await expect(a.getLiveStatus(['1'])).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('times out slow upstreams with a typed error', async () => {
    const slow: FetchLike = (_u, init) =>
      new Promise<Response>((_, rej) =>
        init?.signal?.addEventListener('abort', () =>
          rej(Object.assign(new Error('timeout'), { name: 'TimeoutError' })),
        ),
      );
    await expect(
      requestJson({
        platform: 'twitch',
        sourceId: 'twitch.helix.streams',
        url: 'https://api.twitch.tv/helix/streams',
        schema: z.object({}),
        fetchImpl: slow,
        timeoutMs: 30,
      }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('search puts the exact login first and fills viewer counts', async () => {
    const f = fakeFetch([
      [/oauth2\/token/, token],
      [
        /helix\/search\/channels/,
        () =>
          json({
            data: [
              {
                id: '2',
                broadcaster_login: 'ibai_fan',
                display_name: 'ibai_fan',
                is_live: false,
                game_name: '',
                title: '',
                thumbnail_url: '',
              },
            ],
          }),
      ],
      [
        /helix\/users/,
        () => json({ data: [{ id: '1', login: 'ibai', display_name: 'Ibai', profile_image_url: 'p.png' }] }),
      ],
      [/helix\/streams/, () => json({ data: [stream('1', 54321)] })],
    ]);
    const a = new TwitchAdapter(cfg, noBudget, undefined, f.fetch);
    const hits = await a.search('ibai');
    expect(hits[0]).toMatchObject({ login: 'ibai', isLive: true, viewerCount: 54321, origin: 'official' });
    expect(hits[1]).toMatchObject({ login: 'ibai_fan', isLive: false });
  });

  it('reports follower totals as unavailable without a user token', async () => {
    const a = new TwitchAdapter(cfg, noBudget, undefined, fakeFetch([]).fetch);
    await expect(a.getFollowerCount('1')).resolves.toBeNull();
    expect(a.capabilities().features.followers!.available).toBe(false);
  });

  it('parses Helix durations', () => {
    expect(parseTwitchDuration('3h2m1s')).toBe(10921);
    expect(parseTwitchDuration('45m')).toBe(2700);
    expect(parseTwitchDuration('weird')).toBe(0);
  });
});

describe('InMemoryBudget', () => {
  it('keeps a reserve for interactive requests', async () => {
    const b = new InMemoryBudget({ twitch: 10, kick: 10 }, 0.5);
    for (let i = 0; i < 5; i++) await b.acquire('twitch', 1, 'background', 0);
    await expect(b.acquire('twitch', 1, 'background', 0)).rejects.toMatchObject({ code: 'rate_limited' });
    await expect(b.acquire('twitch', 1, 'interactive', 0)).resolves.toBeUndefined();
  });
  it('honours platform-reported blocks', async () => {
    const b = new InMemoryBudget({ twitch: 100, kick: 100 });
    await b.report('twitch', { remaining: 0, resetAt: new Date(Date.now() + 60_000), limited: true });
    await expect(b.acquire('twitch', 1, 'interactive', 10)).rejects.toMatchObject({ code: 'rate_limited' });
  });
});
