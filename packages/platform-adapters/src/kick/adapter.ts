import { z } from 'zod';
import type {
  ChannelProfile,
  ChannelSummary,
  LiveListing,
  LiveStatus,
  PastBroadcast,
} from '@chosview/shared-types';
import type { RateBudget } from '../budget.ts';
import { PlatformError } from '../errors.ts';
import {
  authorizedCall,
  chunk,
  pickCacheHeaders,
  requestJson,
  type FetchLike,
  type RequestObserver,
} from '../http.ts';
import type { CallOptions, CapabilityReport, FollowerCount, PlatformAdapter, Timed } from '../types.ts';
import { isValidLogin } from '../url.ts';

export const KICK_API = 'https://api.kick.com/public/v1';
export const KICK_API_V2 = 'https://api.kick.com/public/v2';
export const KICK_ID = 'https://id.kick.com';

export interface KickConfig {
  clientId: string | undefined;
  clientSecret: string | undefined;
}

const TokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().optional(),
  token_type: z.string().optional(),
});
const CategorySchema = z
  .object({ id: z.number(), name: z.string(), thumbnail: z.string().nullable().optional() })
  .nullable()
  .optional();
const StreamSchema = z
  .object({
    is_live: z.boolean(),
    is_mature: z.boolean().optional(),
    language: z.string().nullable().optional(),
    start_time: z.string().nullable().optional(),
    thumbnail: z.string().nullable().optional(),
    viewer_count: z.number().int().nonnegative().nullable().optional(),
    custom_tags: z.array(z.string()).nullable().optional(),
  })
  .nullable()
  .optional();
const ChannelSchema = z.object({
  broadcaster_user_id: z.number(),
  slug: z.string(),
  stream_title: z.string().nullable().optional(),
  channel_description: z.string().nullable().optional(),
  banner_picture: z.string().nullable().optional(),
  category: CategorySchema,
  stream: StreamSchema,
});
const UserSchema = z.object({
  user_id: z.number(),
  name: z.string(),
  profile_picture: z.string().nullable().optional(),
});
const LivestreamV1Schema = z.object({
  broadcaster_user_id: z.number(),
  slug: z.string(),
  stream_title: z.string().nullable().optional(),
  language: z.string().nullable().optional(),
  started_at: z.string().nullable().optional(),
  thumbnail: z.string().nullable().optional(),
  viewer_count: z.number().int().nonnegative(),
  profile_picture: z.string().nullable().optional(),
  category: CategorySchema,
});
const wrap = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), message: z.string().optional() });

/** Kick returns Go zero-time for offline streams; treat as absent. */
function realTime(t: string | null | undefined): string | null {
  if (!t || t.startsWith('0001-01-01')) return null;
  return t;
}

/** Kick slugs are the username lower-cased with underscores replaced by hyphens. */
export function kickSlugCandidates(q: string): string[] {
  const base = q.trim().toLowerCase().replace(/\s+/g, '-');
  return [...new Set([base, base.replace(/_/g, '-')])].filter((s) => isValidLogin('kick', s));
}

export class KickAdapter implements PlatformAdapter {
  readonly platform = 'kick' as const;
  readonly simulated = false;
  readonly liveBatchSize = 50;
  private appToken: { value: string; expiresAt: number } | null = null;
  private tokenPromise: Promise<string> | null = null;

  constructor(
    private readonly cfg: KickConfig,
    private readonly budget: RateBudget,
    private readonly observer?: RequestObserver,
    private readonly fetchImpl?: FetchLike,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.cfg.clientId && this.cfg.clientSecret);
  }

  capabilities(): CapabilityReport {
    const c = this.isConfigured();
    const no = 'KICK_CLIENT_ID / KICK_CLIENT_SECRET not set';
    return {
      platform: 'kick',
      configured: c,
      simulated: false,
      features: {
        search: {
          available: c,
          reason: c ? 'Exact slug lookup only — Kick has no official channel search API' : no,
        },
        profile: { available: c, reason: c ? 'GET /channels + GET /users (avatar)' : no },
        live: { available: c, reason: c ? 'GET /channels stream.viewer_count (batched 50)' : no },
        history: { available: false, reason: 'Kick exposes no official past-broadcast endpoint' },
        followers: { available: false, reason: 'Kick exposes no follower count in its public API' },
      },
    };
  }

  private async token(): Promise<string> {
    if (!this.isConfigured())
      throw new PlatformError('kick', 'not_configured', 'Kick credentials are not configured');
    if (this.appToken && this.appToken.expiresAt - 60_000 > Date.now()) return this.appToken.value;
    this.tokenPromise ??= (async () => {
      try {
        const body = new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: this.cfg.clientId!,
          client_secret: this.cfg.clientSecret!,
        });
        const res = await requestJson({
          platform: 'kick',
          sourceId: 'kick.oauth.client_credentials',
          url: `${KICK_ID}/oauth/token`,
          init: { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
          schema: TokenSchema,
          fetchImpl: this.fetchImpl,
          observer: this.observer,
        });
        // Lifetime is undocumented: honour expires_in when present, otherwise assume 1h and rely on 401 refresh.
        this.appToken = {
          value: res.data.access_token,
          expiresAt: Date.now() + (res.data.expires_in ?? 3600) * 1000,
        };
        return res.data.access_token;
      } finally {
        this.tokenPromise = null;
      }
    })();
    return this.tokenPromise;
  }

  private async get<S extends z.ZodType>(
    base: string,
    path: string,
    params: [string, string][],
    schema: S,
    sourceId: string,
    opts: CallOptions = {},
  ) {
    const qs = new URLSearchParams(params).toString();
    const url = `${base}${path}${qs ? `?${qs}` : ''}`;
    return authorizedCall({
      platform: 'kick',
      budget: this.budget,
      priority: opts.priority ?? 'interactive',
      maxWaitMs: opts.maxWaitMs ?? 3000,
      bearer: () => this.token(),
      onUnauthorized: async () => {
        this.appToken = null;
        return true;
      },
      send: (bearer) =>
        requestJson({
          platform: 'kick',
          sourceId,
          url,
          init: { headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json' } },
          schema,
          fetchImpl: this.fetchImpl,
          observer: this.observer,
        }),
    });
  }

  async search(query: string, opts?: CallOptions): Promise<ChannelSummary[]> {
    const candidates = kickSlugCandidates(query);
    if (!candidates.length) return [];
    const profiles = await this.getChannelsByLogin(candidates, opts);
    const live = profiles.length
      ? await this.getLiveStatus(
          profiles.map((p) => p.platformChannelId),
          opts,
        )
      : null;
    return profiles.map((p) => {
      const s = live?.value.get(p.platformChannelId);
      return {
        platform: 'kick',
        platformChannelId: p.platformChannelId,
        login: p.login,
        displayName: p.displayName,
        avatarUrl: p.avatarUrl,
        isLive: s ? true : live ? false : null,
        viewerCount: s?.viewerCount ?? null,
        categoryName: s?.categoryName ?? p.categoryName,
        title: s?.title ?? p.title,
        origin: 'official',
      };
    });
  }

  async getChannelsByLogin(logins: string[], opts?: CallOptions): Promise<ChannelProfile[]> {
    const valid = [...new Set(logins.map((l) => l.toLowerCase()).filter((l) => isValidLogin('kick', l)))];
    return this.channels(
      valid.map((s) => ['slug', s] as [string, string]),
      opts,
    );
  }

  async getChannelsById(ids: string[], opts?: CallOptions): Promise<ChannelProfile[]> {
    const valid = [...new Set(ids.filter((i) => /^\d{1,20}$/.test(i)))];
    return this.channels(
      valid.map((i) => ['broadcaster_user_id', i] as [string, string]),
      opts,
    );
  }

  private async rawChannels(params: [string, string][], opts?: CallOptions) {
    const out: { ch: z.infer<typeof ChannelSchema>; latencyMs: number; headers: Headers }[] = [];
    for (const batch of chunk(params, 50)) {
      try {
        const res = await this.get(
          KICK_API,
          '/channels',
          batch,
          wrap(ChannelSchema),
          'kick.public.channels',
          opts,
        );
        for (const ch of res.data.data) out.push({ ch, latencyMs: res.latencyMs, headers: res.headers });
      } catch (e) {
        // Kick answers 404/400 when none of the slugs exist.
        if (
          e instanceof PlatformError &&
          (e.code === 'not_found' || (e.code === 'bad_request' && batch.length === 1))
        )
          continue;
        throw e;
      }
    }
    return out;
  }

  private async channels(params: [string, string][], opts?: CallOptions): Promise<ChannelProfile[]> {
    if (!params.length) return [];
    const chans = await this.rawChannels(params, opts);
    const users = new Map<number, z.infer<typeof UserSchema>>();
    for (const batch of chunk(
      chans.map((c) => c.ch.broadcaster_user_id),
      50,
    )) {
      try {
        const res = await this.get(
          KICK_API,
          '/users',
          batch.map((id) => ['id', String(id)] as [string, string]),
          wrap(UserSchema),
          'kick.public.users',
          opts,
        );
        for (const u of res.data.data) users.set(u.user_id, u);
      } catch (e) {
        // Avatars are optional: a failure here must not hide the channel.
        if (!(e instanceof PlatformError) || e.code === 'not_configured') throw e;
      }
    }
    return chans.map(({ ch }) => {
      const u = users.get(ch.broadcaster_user_id);
      return {
        platform: 'kick',
        platformChannelId: String(ch.broadcaster_user_id),
        login: ch.slug,
        displayName: u?.name ?? ch.slug,
        avatarUrl: u?.profile_picture || null,
        bannerUrl: ch.banner_picture || null,
        description: ch.channel_description || null,
        broadcasterType: null,
        verified: null, // not exposed by the public API
        createdAt: null, // not exposed by the public API
        language: ch.stream?.language || null,
        categoryId: ch.category ? String(ch.category.id) : null,
        categoryName: ch.category?.name ?? null,
        title: ch.stream_title || null,
        tags: ch.stream?.custom_tags ?? [],
      };
    });
  }

  async getLiveStatus(ids: string[], opts?: CallOptions): Promise<Timed<Map<string, LiveStatus>>> {
    const fetchedAt = new Date();
    const chans = await this.rawChannels(
      [...new Set(ids)]
        .filter((i) => /^\d+$/.test(i))
        .map((i) => ['broadcaster_user_id', i] as [string, string]),
      opts,
    );
    const map = new Map<string, LiveStatus>();
    let latency = 0;
    let cacheHeaders: Record<string, string> = {};
    for (const { ch, latencyMs, headers } of chans) {
      latency = Math.max(latency, latencyMs);
      cacheHeaders = pickCacheHeaders(headers);
      const s = ch.stream;
      if (!s?.is_live) continue;
      const started = realTime(s.start_time);
      map.set(String(ch.broadcaster_user_id), {
        platform: 'kick',
        platformChannelId: String(ch.broadcaster_user_id),
        isLive: true,
        // The channels endpoint exposes no stream id; the start time uniquely identifies a broadcast.
        streamKey: started ? `start:${started}` : null,
        viewerCount: s.viewer_count ?? null,
        startedAt: started,
        title: ch.stream_title || null,
        categoryId: ch.category ? String(ch.category.id) : null,
        categoryName: ch.category?.name ?? null,
        language: s.language || null,
        thumbnailUrl: s.thumbnail || null,
      });
    }
    return { value: map, sourceId: 'kick.public.channels', fetchedAt, latencyMs: latency, cacheHeaders };
  }

  async getTopLive(opts: CallOptions & { limit?: number; language?: string } = {}): Promise<LiveListing[]> {
    const params: [string, string][] = [
      ['sort', 'viewer_count'],
      ['limit', String(Math.min(100, opts.limit ?? 50))],
    ];
    if (opts.language && /^[a-z]{2}$/.test(opts.language)) params.push(['language', opts.language]);
    const res = await this.get(
      KICK_API,
      '/livestreams',
      params,
      wrap(LivestreamV1Schema),
      'kick.public.livestreams',
      opts,
    );
    return res.data.data.map((l) => {
      const started = realTime(l.started_at);
      return {
        platform: 'kick',
        platformChannelId: String(l.broadcaster_user_id),
        isLive: true,
        streamKey: started ? `start:${started}` : null,
        viewerCount: l.viewer_count,
        startedAt: started,
        title: l.stream_title || null,
        categoryId: l.category ? String(l.category.id) : null,
        categoryName: l.category?.name ?? null,
        language: l.language || null,
        thumbnailUrl: l.thumbnail || null,
        login: l.slug,
        displayName: l.slug,
        avatarUrl: l.profile_picture || null,
      };
    });
  }

  async getPastBroadcasts(): Promise<PastBroadcast[] | null> {
    return null; // no official endpoint
  }

  async getFollowerCount(): Promise<FollowerCount | null> {
    return null; // not exposed by the public API
  }

  // ------------------------------------------------------------------ events

  async subscribeEvents(
    broadcasterUserId: string,
    events: string[],
  ): Promise<{ name: string; subscription_id: string | null; error: string | null }[]> {
    await this.budget.acquire('kick', 1, 'background', 10_000);
    const res = await requestJson({
      platform: 'kick',
      sourceId: 'kick.webhook.events',
      url: `${KICK_API}/events/subscriptions`,
      init: {
        method: 'POST',
        headers: { Authorization: `Bearer ${await this.token()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          broadcaster_user_id: Number(broadcasterUserId),
          method: 'webhook',
          events: events.map((name) => ({ name, version: 1 })),
        }),
      },
      schema: wrap(
        z.object({
          name: z.string(),
          subscription_id: z.string().nullable().optional(),
          error: z.string().nullable().optional(),
        }),
      ),
      fetchImpl: this.fetchImpl,
      observer: this.observer,
    });
    return res.data.data.map((d) => ({
      name: d.name,
      subscription_id: d.subscription_id ?? null,
      error: d.error ?? null,
    }));
  }

  /** PEM public key used to verify webhook signatures (no auth; may rotate). */
  async publicKey(): Promise<string> {
    const res = await requestJson({
      platform: 'kick',
      sourceId: 'kick.webhook.events',
      url: `${KICK_API}/public-key`,
      schema: z.object({ data: z.object({ public_key: z.string().min(1) }) }),
      fetchImpl: this.fetchImpl,
      observer: this.observer,
    });
    return res.data.data.public_key;
  }

  /** v2 fallback when v1 livestreams is retired. Returns ids of live broadcasters (no sort by viewers in v2). */
  async listLiveV2(limit = 100, opts?: CallOptions): Promise<string[]> {
    const res = await this.get(
      KICK_API_V2,
      '/livestreams',
      [['limit', String(limit)]],
      wrap(z.object({ broadcaster_user: z.object({ id: z.number() }) })),
      'kick.public.livestreams',
      opts,
    );
    return res.data.data.map((d) => String(d.broadcaster_user.id));
  }
}
