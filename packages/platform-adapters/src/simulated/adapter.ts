import type {
  ChannelProfile,
  ChannelSummary,
  LiveListing,
  LiveStatus,
  PastBroadcast,
  Platform,
} from '@chosview/shared-types';
import type { CapabilityReport, FollowerCount, PlatformAdapter, Timed } from '../types.ts';

/**
 * SIMULATED adapter — for automated tests and credential-less demos only.
 * Enabled exclusively by CHOSVIEW_SIMULATED_PLATFORMS=true. Every channel login starts with "sim",
 * every value is tagged with source "simulated.platform" and the UI shows a permanent banner.
 * Curves are deterministic functions of wall-clock time so the real collector can sample them.
 */

type Scenario = 'organic' | 'raid' | 'flat' | 'steps' | 'periodic';

interface SimChannel {
  id: string;
  login: string;
  name: string;
  scenario: Scenario;
  base: number;
  category: string;
}

const CHANNELS: Record<Platform, SimChannel[]> = {
  twitch: [
    {
      id: '900000001',
      login: 'sim_organic',
      name: 'SIM Organic',
      scenario: 'organic',
      base: 1800,
      category: 'Just Chatting',
    },
    {
      id: '900000002',
      login: 'sim_raid',
      name: 'SIM Raid',
      scenario: 'raid',
      base: 600,
      category: 'Minecraft',
    },
    {
      id: '900000003',
      login: 'sim_flatline',
      name: 'SIM Flatline',
      scenario: 'flat',
      base: 4200,
      category: 'Slots',
    },
    {
      id: '900000004',
      login: 'sim_steps',
      name: 'SIM Steps',
      scenario: 'steps',
      base: 900,
      category: 'Fortnite',
    },
  ],
  kick: [
    {
      id: '800000001',
      login: 'sim-organic',
      name: 'SIM Organic Kick',
      scenario: 'organic',
      base: 2500,
      category: 'Just Chatting',
    },
    {
      id: '800000002',
      login: 'sim-periodic',
      name: 'SIM Periodic Kick',
      scenario: 'periodic',
      base: 3000,
      category: 'Slots & Casino',
    },
  ],
};

const SESSION_MIN = 180;
const CYCLE_MIN = 240;

function hashNoise(seed: number): number {
  let x = Math.sin(seed * 12.9898) * 43758.5453;
  x -= Math.floor(x);
  return x * 2 - 1;
}

/** Minutes into the current session, or null if offline. Channels are phase-shifted. */
function sessionMinute(ch: SimChannel, now: number): { minute: number; start: number } | null {
  const offset = (Number(ch.id) % 7) * 37;
  const m = Math.floor(now / 60_000) + offset;
  const inCycle = m % CYCLE_MIN;
  if (inCycle >= SESSION_MIN) return null;
  const start = (m - inCycle - offset) * 60_000;
  return { minute: inCycle, start };
}

export function simulatedViewers(
  ch: { scenario: Scenario; base: number; id: string },
  minute: number,
): number {
  const seed = Number(ch.id) * 1000 + minute;
  const ramp = Math.min(1, minute / 25);
  const noise = (scale: number) => hashNoise(seed) * scale;
  switch (ch.scenario) {
    case 'organic': {
      const v = ch.base * ramp * (1 + 0.15 * Math.sin(minute / 40)) + noise(Math.sqrt(ch.base) * 1.6);
      return Math.max(0, Math.round(v));
    }
    case 'raid': {
      const raid = minute >= 90 ? 1400 * Math.exp(-(minute - 90) / 35) : 0;
      return Math.max(0, Math.round(ch.base * ramp + raid + noise(Math.sqrt(ch.base) * 1.5)));
    }
    case 'flat':
      // Implausibly stable plateau with tiny jitter.
      return minute < 5 ? Math.round(ch.base * (minute / 5)) : ch.base + Math.round(hashNoise(seed) * 3);
    case 'steps':
      return Math.max(0, Math.round(ch.base * ramp + Math.floor(minute / 30) * 500 + noise(4)));
    case 'periodic':
      return Math.max(
        0,
        Math.round(ch.base * ramp + 400 * (minute % 20 < 10 ? 1 : 0) + noise(Math.sqrt(ch.base))),
      );
  }
}

export function simulatedChatRate(
  ch: SimChannel,
  minute: number,
  viewers: number,
): { messages: number; chatters: number } {
  const seed = Number(ch.id) * 7 + minute;
  const ratio = ch.scenario === 'flat' || ch.scenario === 'steps' ? 0.004 : 0.03;
  const raidBoost = ch.scenario === 'raid' && minute >= 90 && minute < 100 ? 4 : 1;
  const messages = Math.max(0, Math.round(viewers * ratio * raidBoost * (1 + 0.3 * hashNoise(seed))));
  return { messages, chatters: Math.max(0, Math.round(messages * 0.55)) };
}

export class SimulatedAdapter implements PlatformAdapter {
  readonly simulated = true;
  readonly liveBatchSize = 100;
  constructor(
    readonly platform: Platform,
    private readonly clock: () => number = Date.now,
  ) {}

  static channelsFor(platform: Platform): readonly SimChannel[] {
    return CHANNELS[platform];
  }

  isConfigured(): boolean {
    return true;
  }

  capabilities(): CapabilityReport {
    const f = { available: true, reason: 'SIMULATED adapter' };
    return {
      platform: this.platform,
      configured: true,
      simulated: true,
      features: {
        search: f,
        profile: f,
        live: f,
        history: { available: false, reason: 'not simulated' },
        followers: { available: false, reason: 'not simulated' },
      },
    };
  }

  private profile(c: SimChannel): ChannelProfile {
    return {
      platform: this.platform,
      platformChannelId: c.id,
      login: c.login,
      displayName: c.name,
      avatarUrl: null,
      bannerUrl: null,
      description: `SIMULATED channel (${c.scenario} scenario) — not a real streamer.`,
      broadcasterType: null,
      verified: null,
      createdAt: null,
      language: 'en',
      categoryId: c.category,
      categoryName: c.category,
      title: `[SIMULATED] ${c.scenario} scenario`,
      tags: ['simulated'],
    };
  }

  private status(c: SimChannel): LiveStatus | null {
    const now = this.clock();
    const s = sessionMinute(c, now);
    if (!s) return null;
    return {
      platform: this.platform,
      platformChannelId: c.id,
      isLive: true,
      streamKey: `sim:${c.id}:${s.start}`,
      viewerCount: simulatedViewers(c, s.minute),
      startedAt: new Date(s.start).toISOString(),
      title: `[SIMULATED] ${c.scenario} scenario`,
      categoryId: c.category,
      categoryName: c.category,
      language: 'en',
      thumbnailUrl: null,
    };
  }

  async search(query: string): Promise<ChannelSummary[]> {
    const q = query.toLowerCase();
    return CHANNELS[this.platform]
      .filter((c) => c.login.includes(q) || c.name.toLowerCase().includes(q))
      .map((c) => {
        const s = this.status(c);
        return {
          platform: this.platform,
          platformChannelId: c.id,
          login: c.login,
          displayName: c.name,
          avatarUrl: null,
          isLive: Boolean(s),
          viewerCount: s?.viewerCount ?? null,
          categoryName: c.category,
          title: s?.title ?? null,
          origin: 'simulated' as const,
        };
      });
  }

  async getChannelsByLogin(logins: string[]): Promise<ChannelProfile[]> {
    const set = new Set(logins.map((l) => l.toLowerCase()));
    return CHANNELS[this.platform].filter((c) => set.has(c.login)).map((c) => this.profile(c));
  }

  async getChannelsById(ids: string[]): Promise<ChannelProfile[]> {
    const set = new Set(ids);
    return CHANNELS[this.platform].filter((c) => set.has(c.id)).map((c) => this.profile(c));
  }

  async getLiveStatus(ids: string[]): Promise<Timed<Map<string, LiveStatus>>> {
    const map = new Map<string, LiveStatus>();
    for (const c of CHANNELS[this.platform]) {
      if (!ids.includes(c.id)) continue;
      const s = this.status(c);
      if (s) map.set(c.id, s);
    }
    return { value: map, sourceId: 'simulated.platform', fetchedAt: new Date(this.clock()), latencyMs: 1 };
  }

  async getTopLive(): Promise<LiveListing[]> {
    return CHANNELS[this.platform]
      .map((c) => ({ c, s: this.status(c) }))
      .filter((x): x is { c: SimChannel; s: LiveStatus } => x.s !== null)
      .map(({ c, s }) => ({ ...s, login: c.login, displayName: c.name, avatarUrl: null }));
  }

  async getPastBroadcasts(): Promise<PastBroadcast[] | null> {
    return null;
  }

  async getFollowerCount(): Promise<FollowerCount | null> {
    return null;
  }

  chatFor(id: string): { messages: number; chatters: number } | null {
    const c = CHANNELS[this.platform].find((x) => x.id === id);
    if (!c) return null;
    const s = sessionMinute(c, this.clock());
    if (!s) return null;
    return simulatedChatRate(c, s.minute, simulatedViewers(c, s.minute));
  }
}
