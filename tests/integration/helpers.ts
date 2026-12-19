import type { ChannelProfile } from '@chosview/shared-types';

export function profile(over: Partial<ChannelProfile> = {}): ChannelProfile {
  return {
    platform: 'twitch',
    platformChannelId: String(Math.floor(Math.random() * 1e9)),
    login: `user${Math.floor(Math.random() * 1e6)}`,
    displayName: 'User',
    avatarUrl: null,
    bannerUrl: null,
    description: null,
    broadcasterType: null,
    verified: null,
    createdAt: null,
    language: 'es',
    categoryId: '1',
    categoryName: 'Game',
    title: 'T',
    tags: [],
    ...over,
  };
}
