import type { Platform } from '@chosview/shared-types';
import type { RateBudget } from './budget.ts';
import type { FetchLike, RequestObserver } from './http.ts';
import { KickAdapter } from './kick/adapter.ts';
import { SimulatedAdapter } from './simulated/adapter.ts';
import { TwitchAdapter } from './twitch/adapter.ts';
import type { PlatformAdapter } from './types.ts';

export * from './budget.ts';
export * from './errors.ts';
export * from './http.ts';
export * from './types.ts';
export * from './url.ts';
export * from './webhooks.ts';
export * from './chat/aggregator.ts';
export * from './twitch/adapter.ts';
export * from './twitch/irc.ts';
export * from './kick/adapter.ts';
export * from './simulated/adapter.ts';

export interface AdapterSet {
  twitch: PlatformAdapter;
  kick: PlatformAdapter;
  simulated: boolean;
}

export function createAdapters(
  env: Record<string, string | undefined>,
  budget: RateBudget,
  observer?: RequestObserver,
  fetchImpl?: FetchLike,
): AdapterSet {
  if (env.CHOSVIEW_SIMULATED_PLATFORMS === 'true') {
    return { twitch: new SimulatedAdapter('twitch'), kick: new SimulatedAdapter('kick'), simulated: true };
  }
  return {
    twitch: new TwitchAdapter(
      {
        clientId: env.TWITCH_CLIENT_ID,
        clientSecret: env.TWITCH_CLIENT_SECRET,
        userAccessToken: env.TWITCH_USER_ACCESS_TOKEN,
        userRefreshToken: env.TWITCH_USER_REFRESH_TOKEN,
      },
      budget,
      observer,
      fetchImpl,
    ),
    kick: new KickAdapter(
      { clientId: env.KICK_CLIENT_ID, clientSecret: env.KICK_CLIENT_SECRET },
      budget,
      observer,
      fetchImpl,
    ),
    simulated: false,
  };
}

export function adapterFor(set: AdapterSet, platform: Platform): PlatformAdapter {
  return set[platform];
}

/** Default per-minute budgets. Twitch reports its real bucket via headers (typically 800/min). */
export function platformBudgets(
  env: Record<string, string | undefined>,
): Record<Platform, { capacity: number; perMinute: number }> {
  const kick = Math.max(10, Number(env.KICK_RATE_PER_MINUTE ?? 120) || 120);
  return { twitch: { capacity: 800, perMinute: 800 }, kick: { capacity: kick, perMinute: kick } };
}
