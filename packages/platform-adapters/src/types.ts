import type {
  ChannelProfile,
  ChannelSummary,
  LiveListing,
  LiveStatus,
  PastBroadcast,
  Platform,
} from '@chosview/shared-types';
import type { RequestPriority } from './budget.ts';

export interface CallOptions {
  priority?: RequestPriority;
  /** Max time to wait for budget before failing with rate_limited. */
  maxWaitMs?: number;
}

export interface Timed<T> {
  value: T;
  sourceId: string;
  fetchedAt: Date;
  latencyMs: number;
  /** Raw cache-related response headers for the Research Lab staleness analysis. */
  cacheHeaders?: Record<string, string>;
}

export interface FollowerCount {
  total: number;
  sourceId: string;
}

export interface CapabilityReport {
  platform: Platform;
  configured: boolean;
  simulated: boolean;
  features: Record<string, { available: boolean; reason: string }>;
}

/** Common interface every platform adapter implements. */
export interface PlatformAdapter {
  readonly platform: Platform;
  readonly simulated: boolean;
  isConfigured(): boolean;
  capabilities(): CapabilityReport;
  search(query: string, opts?: CallOptions): Promise<ChannelSummary[]>;
  getChannelsByLogin(logins: string[], opts?: CallOptions): Promise<ChannelProfile[]>;
  getChannelsById(ids: string[], opts?: CallOptions): Promise<ChannelProfile[]>;
  /** Live status for many channels. Channels missing from the result map are offline. */
  getLiveStatus(ids: string[], opts?: CallOptions): Promise<Timed<Map<string, LiveStatus>>>;
  getTopLive(opts?: CallOptions & { limit?: number; language?: string }): Promise<LiveListing[]>;
  getPastBroadcasts(id: string, opts?: CallOptions): Promise<PastBroadcast[] | null>;
  getFollowerCount(id: string, opts?: CallOptions): Promise<FollowerCount | null>;
  /** Max ids per getLiveStatus request (batching). */
  readonly liveBatchSize: number;
}
