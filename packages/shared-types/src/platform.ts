import { z } from 'zod';

export const PLATFORMS = ['twitch', 'kick'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PlatformSchema = z.enum(PLATFORMS);

export const PLATFORM_META: Record<
  Platform,
  { name: string; color: string; channelUrl: (login: string) => string }
> = {
  twitch: {
    name: 'Twitch',
    color: '#9146FF',
    channelUrl: (l) => `https://www.twitch.tv/${encodeURIComponent(l)}`,
  },
  kick: { name: 'Kick', color: '#53FC18', channelUrl: (l) => `https://kick.com/${encodeURIComponent(l)}` },
};

/** Minimal search hit shown in autocomplete. */
export interface ChannelSummary {
  platform: Platform;
  platformChannelId: string;
  login: string;
  displayName: string;
  avatarUrl: string | null;
  isLive: boolean | null;
  viewerCount: number | null;
  categoryName: string | null;
  title: string | null;
  /** 'official' = from platform API, 'local' = from ChosView's DB of already-known channels */
  origin: 'official' | 'local' | 'simulated';
}

export interface ChannelProfile {
  platform: Platform;
  platformChannelId: string;
  login: string;
  displayName: string;
  avatarUrl: string | null;
  bannerUrl: string | null;
  description: string | null;
  broadcasterType: string | null;
  /** true/false only when the API states it; null otherwise */
  verified: boolean | null;
  createdAt: string | null;
  language: string | null;
  categoryId: string | null;
  categoryName: string | null;
  title: string | null;
  tags: string[];
}

export interface LiveStatus {
  platform: Platform;
  platformChannelId: string;
  isLive: boolean;
  /** platform stream id when exposed, otherwise a stable synthetic key derived from start time */
  streamKey: string | null;
  viewerCount: number | null;
  startedAt: string | null;
  title: string | null;
  categoryId: string | null;
  categoryName: string | null;
  language: string | null;
  thumbnailUrl: string | null;
}

export interface LiveListing extends LiveStatus {
  login: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface PastBroadcast {
  id: string;
  title: string;
  createdAt: string;
  durationSeconds: number;
  viewCount: number | null;
  url: string;
}

export const LOGIN_PATTERNS: Record<Platform, RegExp> = {
  // Twitch logins: letters, digits, underscore. Max 25.
  twitch: /^[a-z0-9_]{1,25}$/,
  // Kick slugs: letters, digits, underscore and hyphen. Max 25 (API limit on slug param).
  kick: /^[a-z0-9_-]{1,25}$/,
};

export const SearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  platform: z.enum(['twitch', 'kick', 'all']).default('all'),
});
