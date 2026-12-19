import 'server-only';
import { PLATFORMS, type ChannelSummary, type LiveStatus, type Platform } from '@chosview/shared-types';
import {
  type ChannelRow,
  cacheGet,
  cacheSet,
  getChannelByLogin,
  searchLocalChannels,
  setFollowers,
  setLiveState,
  upsertChannel,
} from '@chosview/database';
import { isPlatformError, isValidLogin, parseChannelInput } from '@chosview/platform-adapters';
import { db } from './db';
import { adapter } from './platforms';

const PROFILE_TTL_MS = 10 * 60_000;

export interface SearchResult {
  hits: ChannelSummary[];
  errors: { platform: Platform; code: string }[];
  parsed: { platform: Platform | null; login: string; fromUrl: boolean } | null;
}

function localToSummary(c: ChannelRow): ChannelSummary {
  return {
    platform: c.platform_id,
    platformChannelId: c.platform_channel_id,
    login: c.login,
    displayName: c.display_name,
    avatarUrl: c.avatar_url,
    isLive: c.is_live,
    viewerCount: c.last_viewer_count,
    categoryName: c.category_name,
    title: c.title,
    origin: 'local',
  };
}

/** Universal search: parses URLs/logins, queries each platform's official API (cached 60s) and ChosView's own index. */
export async function searchChannels(raw: string, platformFilter: Platform | 'all'): Promise<SearchResult> {
  const parsed = parseChannelInput(raw);
  const query = parsed?.login ?? raw.trim().slice(0, 100);
  const targets: Platform[] = parsed?.platform
    ? [parsed.platform]
    : platformFilter === 'all'
      ? [...PLATFORMS]
      : [platformFilter];
  const errors: SearchResult['errors'] = [];
  const results = await Promise.all(
    targets.map(async (p) => {
      const a = adapter(p);
      if (!a.isConfigured()) {
        errors.push({ platform: p, code: 'not_configured' });
        return [] as ChannelSummary[];
      }
      const key = `search:${a.simulated ? 'sim:' : ''}${p}:${query.toLowerCase()}`;
      const cached = await cacheGet<ChannelSummary[]>(db(), key);
      if (cached) return cached;
      try {
        const hits = await a.search(query, { priority: 'interactive', maxWaitMs: 2500 });
        await cacheSet(db(), key, hits, 60);
        return hits;
      } catch (e) {
        errors.push({ platform: p, code: isPlatformError(e) ? e.code : 'error' });
        return [];
      }
    }),
  );
  const official = results.flat();
  const seen = new Set(official.map((h) => `${h.platform}:${h.platformChannelId}`));
  const local = (await searchLocalChannels(db(), query, parsed?.platform ?? platformFilter, 6))
    .map(localToSummary)
    .filter((h) => !seen.has(`${h.platform}:${h.platformChannelId}`));
  const q = query.toLowerCase();
  const score = (h: ChannelSummary) =>
    (h.login.toLowerCase() === q ? 0 : h.login.toLowerCase().startsWith(q) ? 1 : 2) - (h.isLive ? 0.5 : 0);
  return { hits: [...official, ...local].sort((a, b) => score(a) - score(b)).slice(0, 16), errors, parsed };
}

function offlineStatus(platform: Platform, platformChannelId: string): LiveStatus {
  return {
    platform,
    platformChannelId,
    isLive: false,
    streamKey: null,
    viewerCount: null,
    startedAt: null,
    title: null,
    categoryId: null,
    categoryName: null,
    language: null,
    thumbnailUrl: null,
  };
}

export type ResolveResult =
  | { status: 'ok'; channel: ChannelRow; refreshed: boolean; warning: string | null }
  | { status: 'not_found' }
  | { status: 'invalid' }
  | { status: 'unavailable'; code: string };

/** Loads a channel profile; refreshes it from the platform when missing or older than 10 minutes. */
export async function resolveChannel(platform: Platform, loginRaw: string): Promise<ResolveResult> {
  const login = decodeURIComponent(loginRaw).toLowerCase();
  if (!isValidLogin(platform, login)) return { status: 'invalid' };
  const sql = db();
  const existing = await getChannelByLogin(sql, platform, login);
  if (existing && Date.now() - existing.last_refreshed_at.getTime() < PROFILE_TTL_MS) {
    return { status: 'ok', channel: existing, refreshed: false, warning: null };
  }
  const a = adapter(platform);
  if (!a.isConfigured()) {
    return existing
      ? { status: 'ok', channel: existing, refreshed: false, warning: 'not_configured' }
      : { status: 'unavailable', code: 'not_configured' };
  }
  try {
    const [profile] = await a.getChannelsByLogin([login], { priority: 'interactive', maxWaitMs: 3000 });
    if (!profile)
      return existing
        ? { status: 'ok', channel: existing, refreshed: false, warning: 'not_found_now' }
        : { status: 'not_found' };
    const channel = await upsertChannel(sql, profile);
    const followersDue = !channel.followers_at || Date.now() - channel.followers_at.getTime() > 6 * 3600_000;
    // Live status and follower total are independent: fetch them in parallel.
    const [live, followers] = await Promise.all([
      a.getLiveStatus([profile.platformChannelId], { priority: 'interactive', maxWaitMs: 3000 }),
      followersDue
        ? a
            .getFollowerCount(profile.platformChannelId, { priority: 'interactive', maxWaitMs: 2000 })
            .catch(() => null)
        : Promise.resolve(null),
    ]);
    const s = live.value.get(profile.platformChannelId);
    await Promise.all([
      setLiveState(sql, channel.id, s ?? offlineStatus(platform, profile.platformChannelId)),
      followers ? setFollowers(sql, channel.id, followers.total, followers.sourceId) : Promise.resolve(),
    ]);
    const fresh = (await getChannelByLogin(sql, platform, profile.login))!;
    return { status: 'ok', channel: fresh, refreshed: true, warning: null };
  } catch (e) {
    const code = isPlatformError(e) ? e.code : 'error';
    if (existing) return { status: 'ok', channel: existing, refreshed: false, warning: code };
    if (code === 'not_found') return { status: 'not_found' };
    return { status: 'unavailable', code };
  }
}
