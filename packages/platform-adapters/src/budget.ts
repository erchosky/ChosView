import type { Platform } from '@chosview/shared-types';
import { PlatformError } from './errors.ts';

export type RequestPriority = 'interactive' | 'background';

/**
 * Shared request budget. The production implementation is backed by Postgres (rate_buckets) so
 * every process shares the platform's per-client-id limit; tests use InMemoryBudget.
 */
export interface RateBudget {
  /** Resolves when `cost` points may be spent; rejects with PlatformError('rate_limited') if the wait would exceed maxWaitMs. */
  acquire(platform: Platform, cost: number, priority: RequestPriority, maxWaitMs: number): Promise<void>;
  /** Feed back what the platform reported (e.g. Twitch Ratelimit-Remaining / Ratelimit-Reset). */
  report(
    platform: Platform,
    info: { remaining: number | null; resetAt: Date | null; limited: boolean },
  ): Promise<void>;
}

export class InMemoryBudget implements RateBudget {
  private tokens: Record<string, number> = {};
  private last: Record<string, number> = {};
  private blockedUntil: Record<string, number> = {};
  constructor(
    private readonly perMinute: Record<Platform, number>,
    private readonly reserveFraction = 0.2,
  ) {}

  private refill(p: Platform): number {
    const cap = this.perMinute[p];
    const now = Date.now();
    const t = this.tokens[p] ?? cap;
    const elapsed = (now - (this.last[p] ?? now)) / 1000;
    const next = Math.min(cap, t + (elapsed * cap) / 60);
    this.tokens[p] = next;
    this.last[p] = now;
    return next;
  }

  async acquire(
    platform: Platform,
    cost: number,
    priority: RequestPriority,
    maxWaitMs: number,
  ): Promise<void> {
    const reserve = priority === 'background' ? this.perMinute[platform] * this.reserveFraction : 0;
    const deadline = Date.now() + maxWaitMs;
    for (;;) {
      const blocked = (this.blockedUntil[platform] ?? 0) - Date.now();
      const t = this.refill(platform);
      if (blocked <= 0 && t - cost >= reserve) {
        this.tokens[platform] = t - cost;
        return;
      }
      const need = Math.max(blocked, ((cost + reserve - t) * 60_000) / this.perMinute[platform]);
      if (Date.now() + need > deadline) {
        throw new PlatformError(platform, 'rate_limited', 'Local request budget exhausted', {
          retryAfterMs: Math.ceil(need),
        });
      }
      await new Promise((r) => setTimeout(r, Math.min(need, 1000)));
    }
  }

  async report(
    platform: Platform,
    info: { remaining: number | null; resetAt: Date | null; limited: boolean },
  ): Promise<void> {
    if (info.remaining !== null) this.tokens[platform] = Math.min(this.refill(platform), info.remaining);
    if (info.limited) this.blockedUntil[platform] = info.resetAt?.getTime() ?? Date.now() + 60_000;
  }
}
