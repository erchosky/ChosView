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

export const TWITCH_API = 'https://api.twitch.tv/helix';
export const TWITCH_ID = 'https://id.twitch.tv/oauth2';

export interface TwitchConfig {
  clientId: string | undefined;
  clientSecret: string | undefined;
  userAccessToken?: string | undefined;
  userRefreshToken?: string | undefined;
}

const TokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number(),
  token_type: z.string(),
});
const ValidateSchema = z.object({ client_id: z.string(), expires_in: z.number() });
const UserSchema = z.object({
  id: z.string(),
  login: z.string(),
  display_name: z.string(),
  type: z.string().optional(),
  broadcaster_type: z.string().optional(),
  description: z.string().optional(),
  profile_image_url: z.string().optional(),
  offline_image_url: z.string().optional(),
  created_at: z.string().optional(),
});
const StreamSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  user_login: z.string(),
  user_name: z.string(),
  game_id: z.string().optional().default(''),
  game_name: z.string().optional().default(''),
  type: z.string().optional(),
  title: z.string().optional().default(''),
  viewer_count: z.number().int().nonnegative(),
  started_at: z.string(),
  language: z.string().optional().default(''),
  thumbnail_url: z.string().optional().default(''),
  tags: z.array(z.string()).nullable().optional(),
});
const ChannelInfoSchema = z.object({
  broadcaster_id: z.string(),
  broadcaster_login: z.string(),
  broadcaster_name: z.string(),
  broadcaster_language: z.string().optional().default(''),
  game_id: z.string().optional().default(''),
  game_name: z.string().optional().default(''),
  title: z.string().optional().default(''),
  tags: z.array(z.string()).nullable().optional(),
});
const SearchSchema = z.object({
  id: z.string(),
  broadcaster_login: z.string(),
  display_name: z.string(),
  broadcaster_language: z.string().optional().default(''),
  game_name: z.string().optional().default(''),
  is_live: z.boolean(),
  thumbnail_url: z.string().optional().default(''),
  title: z.string().optional().default(''),
});
const VideoSchema = z.object({
  id: z.string(),
  title: z.string(),
  created_at: z.string(),
  url: z.string(),
  view_count: z.number().optional(),
  duration: z.string(),
  type: z.string().optional(),
});
const page = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), pagination: z.object({ cursor: z.string().optional() }).optional() });
const FollowersSchema = z.object({ total: z.number().int().nonnegative() });

/** "3h2m1s" → seconds */
export function parseTwitchDuration(d: string): number {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(d);
  if (!m) return 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

export class TwitchAdapter implements PlatformAdapter {
  readonly platform = 'twitch' as const;
  readonly simulated = false;
  readonly liveBatchSize = 100;
  private appToken: { value: string; expiresAt: number; validatedAt: number } | null = null;
  private tokenPromise: Promise<string> | null = null;
  private userToken: string | undefined;

  constructor(
    private readonly cfg: TwitchConfig,
    private readonly budget: RateBudget,
    private readonly observer?: RequestObserver,
    private readonly fetchImpl?: FetchLike,
  ) {
    this.userToken = cfg.userAccessToken || undefined;
  }

  isConfigured(): boolean {
    return Boolean(this.cfg.clientId && this.cfg.clientSecret);
  }

  capabilities(): CapabilityReport {
    const c = this.isConfigured();
    const no = 'TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET not set';
    return {
      platform: 'twitch',
      configured: c,
      simulated: false,
      features: {
        search: { available: c, reason: c ? 'Helix Search Channels + exact Get Users' : no },
        profile: { available: c, reason: c ? 'Helix Get Users + Get Channel Information' : no },
        live: { available: c, reason: c ? 'Helix Get Streams (batched 100)' : no },
        history: {
          available: c,
          reason: c ? 'Helix Get Videos (archives only: durations, no viewer history)' : no,
        },
        followers: {
          available: c && Boolean(this.userToken || this.cfg.userRefreshToken),
          reason:
            this.userToken || this.cfg.userRefreshToken
              ? 'Get Channel Followers (total) with user token'
              : 'Needs a user access token (TWITCH_USER_ACCESS_TOKEN)',
        },
      },
    };
  }

  // ------------------------------------------------------------------ auth

  private async token(): Promise<string> {
    if (!this.isConfigured())
      throw new PlatformError('twitch', 'not_configured', 'Twitch credentials are not configured');
    const now = Date.now();
    if (this.appToken && this.appToken.expiresAt - 60_000 > now) {
      // Twitch requires validating app tokens hourly.
      if (now - this.appToken.validatedAt > 3600_000)
        void this.validate().catch(() => (this.appToken = null));
      return this.appToken.value;
    }
    this.tokenPromise ??= (async () => {
      try {
        const body = new URLSearchParams({
          client_id: this.cfg.clientId!,
          client_secret: this.cfg.clientSecret!,
          grant_type: 'client_credentials',
        });
        const res = await requestJson({
          platform: 'twitch',
          sourceId: 'twitch.oauth.client_credentials',
          url: `${TWITCH_ID}/token`,
          init: { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
          schema: TokenSchema,
          fetchImpl: this.fetchImpl,
          observer: this.observer,
        });
        this.appToken = {
          value: res.data.access_token,
          expiresAt: Date.now() + res.data.expires_in * 1000,
          validatedAt: Date.now(),
        };
        return res.data.access_token;
      } finally {
        this.tokenPromise = null;
      }
    })();
    return this.tokenPromise;
  }

  /** GET /oauth2/validate — required at startup and hourly by Twitch policy. */
  async validate(): Promise<{ valid: boolean; expiresIn: number | null }> {
    if (!this.appToken) {
      await this.token();
      const fresh = this.appToken as { expiresAt: number } | null;
      return { valid: true, expiresIn: fresh ? Math.round((fresh.expiresAt - Date.now()) / 1000) : null };
    }
    try {
      const res = await requestJson({
        platform: 'twitch',
        sourceId: 'twitch.oauth.client_credentials',
        url: `${TWITCH_ID}/validate`,
        init: { headers: { Authorization: `OAuth ${this.appToken.value}` } },
        schema: ValidateSchema,
        fetchImpl: this.fetchImpl,
        observer: this.observer,
      });
      this.appToken.validatedAt = Date.now();
      return { valid: true, expiresIn: res.data.expires_in };
    } catch (e) {
      if (e instanceof PlatformError && e.code === 'unauthorized') {
        this.appToken = null;
        return { valid: false, expiresIn: null };
      }
      throw e;
    }
  }

  private async refreshUserToken(): Promise<boolean> {
    if (!this.cfg.userRefreshToken || !this.isConfigured()) return false;
    const body = new URLSearchParams({
      client_id: this.cfg.clientId!,
      client_secret: this.cfg.clientSecret!,
      grant_type: 'refresh_token',
      refresh_token: this.cfg.userRefreshToken,
    });
    const res = await requestJson({
      platform: 'twitch',
      sourceId: 'twitch.oauth.client_credentials',
      url: `${TWITCH_ID}/token`,
      init: { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      schema: z.object({ access_token: z.string(), refresh_token: z.string().optional() }),
      fetchImpl: this.fetchImpl,
      observer: this.observer,
    });
    this.userToken = res.data.access_token;
    return true;
  }

  // ------------------------------------------------------------------ core GET

  private async get<S extends z.ZodType>(
    path: string,
    params: [string, string][],
    schema: S,
    sourceId: string,
    opts: CallOptions = {},
    useUserToken = false,
  ): Promise<{ data: z.infer<S>; latencyMs: number; headers: Headers }> {
    const qs = new URLSearchParams(params).toString();
    const url = `${TWITCH_API}${path}${qs ? `?${qs}` : ''}`;
    const res = await authorizedCall({
      platform: 'twitch',
      budget: this.budget,
      priority: opts.priority ?? 'interactive',
      maxWaitMs: opts.maxWaitMs ?? 3000,
      bearer: async () => {
        const t = useUserToken ? this.userToken : await this.token();
        if (!t) throw new PlatformError('twitch', 'not_configured', 'No Twitch user token configured');
        return t;
      },
      onUnauthorized: async () => {
        if (useUserToken) return this.refreshUserToken();
        this.appToken = null;
        return true;
      },
      send: (bearer) =>
        requestJson({
          platform: 'twitch',
          sourceId,
          url,
          init: { headers: { 'Client-Id': this.cfg.clientId!, Authorization: `Bearer ${bearer}` } },
          schema,
          fetchImpl: this.fetchImpl,
          observer: this.observer,
        }),
    });
    await this.reportBudget(res.headers, false);
    return { data: res.data, latencyMs: res.latencyMs, headers: res.headers };
  }

  private async reportBudget(h: Headers, limited: boolean): Promise<void> {
    const remaining = h.get('ratelimit-remaining');
    const reset = h.get('ratelimit-reset');
    if (remaining === null) return;
    await this.budget.report('twitch', {
      remaining: Number(remaining),
      resetAt: reset ? new Date(Number(reset) * 1000) : null,
      limited,
    });
  }

  // ------------------------------------------------------------------ public API

  async search(query: string, opts?: CallOptions): Promise<ChannelSummary[]> {
    const q = query.trim().slice(0, 100);
    if (!q) return [];
    const exactLogin = isValidLogin('twitch', q) ? q.toLowerCase() : null;
    const [found, exact] = await Promise.all([
      this.get(
        '/search/channels',
        [
          ['query', q],
          ['first', '10'],
        ],
        page(SearchSchema),
        'twitch.helix.search_channels',
        opts,
      ),
      exactLogin
        ? this.get('/users', [['login', exactLogin]], page(UserSchema), 'twitch.helix.users', opts)
        : Promise.resolve(null),
    ]);
    const hits: ChannelSummary[] = found.data.data.map((c) => ({
      platform: 'twitch',
      platformChannelId: c.id,
      login: c.broadcaster_login,
      displayName: c.display_name,
      avatarUrl: c.thumbnail_url || null,
      isLive: c.is_live,
      viewerCount: null,
      categoryName: c.game_name || null,
      title: c.title || null,
      origin: 'official',
    }));
    const exactUser = exact?.data.data[0];
    if (exactUser && !hits.some((h) => h.platformChannelId === exactUser.id)) {
      hits.unshift({
        platform: 'twitch',
        platformChannelId: exactUser.id,
        login: exactUser.login,
        displayName: exactUser.display_name,
        avatarUrl: exactUser.profile_image_url || null,
        isLive: null,
        viewerCount: null,
        categoryName: null,
        title: null,
        origin: 'official',
      });
    } else if (exactUser) {
      const i = hits.findIndex((h) => h.platformChannelId === exactUser.id);
      hits.unshift(...hits.splice(i, 1));
    }
    // Viewer counts for live hits (search does not include them).
    const liveIds = hits.filter((h) => h.isLive !== false).map((h) => h.platformChannelId);
    if (liveIds.length) {
      const live = await this.getLiveStatus(liveIds, opts);
      for (const h of hits) {
        const s = live.value.get(h.platformChannelId);
        h.isLive = Boolean(s);
        if (s) {
          h.viewerCount = s.viewerCount;
          h.categoryName = s.categoryName ?? h.categoryName;
          h.title = s.title ?? h.title;
        }
      }
    }
    return hits;
  }

  async getChannelsByLogin(logins: string[], opts?: CallOptions): Promise<ChannelProfile[]> {
    const valid = [...new Set(logins.map((l) => l.toLowerCase()).filter((l) => isValidLogin('twitch', l)))];
    return this.profiles(
      valid.map((l) => ['login', l] as [string, string]),
      opts,
    );
  }

  async getChannelsById(ids: string[], opts?: CallOptions): Promise<ChannelProfile[]> {
    const valid = [...new Set(ids.filter((i) => /^\d{1,20}$/.test(i)))];
    return this.profiles(
      valid.map((i) => ['id', i] as [string, string]),
      opts,
    );
  }

  private async profiles(params: [string, string][], opts?: CallOptions): Promise<ChannelProfile[]> {
    const out: ChannelProfile[] = [];
    for (const batch of chunk(params, 100)) {
      const users = (await this.get('/users', batch, page(UserSchema), 'twitch.helix.users', opts)).data.data;
      if (!users.length) continue;
      const info = (
        await this.get(
          '/channels',
          users.map((u) => ['broadcaster_id', u.id] as [string, string]),
          page(ChannelInfoSchema),
          'twitch.helix.channels',
          opts,
        )
      ).data.data;
      const byId = new Map(info.map((c) => [c.broadcaster_id, c]));
      for (const u of users) {
        const c = byId.get(u.id);
        out.push({
          platform: 'twitch',
          platformChannelId: u.id,
          login: u.login,
          displayName: u.display_name,
          avatarUrl: u.profile_image_url || null,
          bannerUrl: u.offline_image_url || null,
          description: u.description || null,
          broadcasterType: u.broadcaster_type || null,
          // Twitch exposes "partner"/"affiliate", not a verification flag; partner is the closest official signal.
          verified: u.broadcaster_type === 'partner' ? true : null,
          createdAt: u.created_at ?? null,
          language: c?.broadcaster_language || null,
          categoryId: c?.game_id || null,
          categoryName: c?.game_name || null,
          title: c?.title || null,
          tags: c?.tags ?? [],
        });
      }
    }
    return out;
  }

  async getLiveStatus(ids: string[], opts?: CallOptions): Promise<Timed<Map<string, LiveStatus>>> {
    const map = new Map<string, LiveStatus>();
    let latency = 0;
    let cacheHeaders: Record<string, string> = {};
    const fetchedAt = new Date();
    for (const batch of chunk([...new Set(ids)], 100)) {
      const res = await this.get(
        '/streams',
        [...batch.map((i) => ['user_id', i] as [string, string]), ['first', '100']],
        page(StreamSchema),
        'twitch.helix.streams',
        opts,
      );
      latency += res.latencyMs;
      cacheHeaders = pickCacheHeaders(res.headers);
      for (const s of res.data.data) map.set(s.user_id, toLive(s));
    }
    return { value: map, sourceId: 'twitch.helix.streams', fetchedAt, latencyMs: latency, cacheHeaders };
  }

  async getTopLive(opts: CallOptions & { limit?: number; language?: string } = {}): Promise<LiveListing[]> {
    const params: [string, string][] = [['first', String(Math.min(100, opts.limit ?? 50))]];
    if (opts.language && /^[a-z]{2}$/.test(opts.language)) params.push(['language', opts.language]);
    const res = await this.get('/streams', params, page(StreamSchema), 'twitch.helix.top_streams', opts);
    const streams = res.data.data;
    const users = streams.length
      ? (
          await this.get(
            '/users',
            streams.map((s) => ['id', s.user_id] as [string, string]),
            page(UserSchema),
            'twitch.helix.users',
            opts,
          )
        ).data.data
      : [];
    const avatars = new Map(users.map((u) => [u.id, u.profile_image_url ?? null]));
    return streams.map((s) => ({
      ...toLive(s),
      login: s.user_login,
      displayName: s.user_name,
      avatarUrl: avatars.get(s.user_id) ?? null,
    }));
  }

  async getPastBroadcasts(id: string, opts?: CallOptions): Promise<PastBroadcast[]> {
    const res = await this.get(
      '/videos',
      [
        ['user_id', id],
        ['type', 'archive'],
        ['first', '100'],
      ],
      page(VideoSchema),
      'twitch.helix.videos',
      opts,
    );
    return res.data.data.map((v) => ({
      id: v.id,
      title: v.title,
      createdAt: v.created_at,
      durationSeconds: parseTwitchDuration(v.duration),
      viewCount: v.view_count ?? null,
      url: v.url,
    }));
  }

  async getFollowerCount(id: string, opts?: CallOptions): Promise<FollowerCount | null> {
    if (!this.userToken && !this.cfg.userRefreshToken) return null;
    if (!this.userToken) await this.refreshUserToken();
    const res = await this.get(
      '/channels/followers',
      [
        ['broadcaster_id', id],
        ['first', '1'],
      ],
      FollowersSchema,
      'twitch.helix.followers',
      opts,
      true,
    );
    return { total: res.data.total, sourceId: 'twitch.helix.followers' };
  }

  // ------------------------------------------------------------------ EventSub management (webhook transport)

  async createEventSubSubscription(
    type: string,
    condition: Record<string, string>,
    callback: string,
    secret: string,
  ): Promise<{ id: string; status: string }> {
    await this.budget.acquire('twitch', 1, 'background', 10_000);
    const res = await requestJson({
      platform: 'twitch',
      sourceId: 'twitch.eventsub.webhook',
      url: `${TWITCH_API}/eventsub/subscriptions`,
      init: {
        method: 'POST',
        headers: {
          'Client-Id': this.cfg.clientId!,
          Authorization: `Bearer ${await this.token()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type,
          version: '1',
          condition,
          transport: { method: 'webhook', callback, secret },
        }),
      },
      schema: z.object({ data: z.array(z.object({ id: z.string(), status: z.string() })) }),
      fetchImpl: this.fetchImpl,
      observer: this.observer,
    });
    const sub = res.data.data[0];
    if (!sub) throw new PlatformError('twitch', 'invalid_response', 'EventSub returned no subscription');
    return sub;
  }
}

function toLive(s: z.infer<typeof StreamSchema>): LiveStatus {
  return {
    platform: 'twitch',
    platformChannelId: s.user_id,
    isLive: true,
    streamKey: s.id,
    viewerCount: s.viewer_count,
    startedAt: s.started_at,
    title: s.title || null,
    categoryId: s.game_id || null,
    categoryName: s.game_name || null,
    language: s.language || null,
    thumbnailUrl: s.thumbnail_url
      ? s.thumbnail_url.replace('{width}', '440').replace('{height}', '248')
      : null,
  };
}
