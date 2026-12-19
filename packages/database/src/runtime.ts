import type { AnySql } from './client.ts';
import { ensureBucket, recordSourceResult, syncBucket, takeTokens } from './repos/ops.ts';

type Platform = 'twitch' | 'kick';
type Priority = 'interactive' | 'background';

export interface BucketConfig {
  capacity: number;
  perMinute: number;
}

/**
 * RateBudget implementation backed by Postgres so every process (web replicas, collectors) shares
 * one budget per platform client id. Background work keeps a 20% reserve for visitor requests.
 */
export class PgRateBudget {
  private readonly ensured = new Set<string>();
  constructor(
    private readonly sql: AnySql,
    private readonly buckets: Record<Platform, BucketConfig>,
    private readonly makeError: (platform: Platform, retryAfterMs: number) => Error,
    private readonly reserveFraction = 0.2,
  ) {}

  async acquire(platform: Platform, cost: number, priority: Priority, maxWaitMs: number): Promise<void> {
    const b = this.buckets[platform];
    const spec = { key: `platform:${platform}`, capacity: b.capacity, refillPerSecond: b.perMinute / 60 };
    const reserve = priority === 'background' ? b.capacity * this.reserveFraction : 0;
    const deadline = Date.now() + maxWaitMs;
    for (;;) {
      if (!this.ensured.has(spec.key)) {
        await ensureBucket(this.sql, spec);
        this.ensured.add(spec.key);
      }
      const r = await takeTokens(this.sql, spec.key, cost, reserve);
      if (r.granted) return;
      if (r.missing) {
        this.ensured.delete(spec.key);
        continue;
      }
      const wait = Math.max(50, r.waitMs);
      if (Date.now() + wait > deadline) throw this.makeError(platform, wait);
      await new Promise((res) => setTimeout(res, Math.min(wait, 2000)));
    }
  }

  async report(
    platform: Platform,
    info: { remaining: number | null; resetAt: Date | null; limited: boolean },
  ): Promise<void> {
    if (info.remaining === null && !info.limited) return;
    await syncBucket(this.sql, `platform:${platform}`, info.remaining ?? 0, info.resetAt, info.limited);
  }
}

/** Buffers per-source success/latency/error counters and flushes them periodically (one write per source). */
export class SourceStatsRecorder {
  private pending = new Map<string, { ok: number; fail: number; latency: number[]; error?: string }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(
    private readonly sql: AnySql,
    flushMs = 10_000,
  ) {
    this.timer = setInterval(() => void this.flush().catch(() => undefined), flushMs);
    this.timer.unref?.();
  }

  record = (e: { sourceId: string; ok: boolean; latencyMs: number; error?: string }): void => {
    const p = this.pending.get(e.sourceId) ?? { ok: 0, fail: 0, latency: [] };
    if (e.ok) p.ok++;
    else {
      p.fail++;
      p.error = e.error;
    }
    p.latency.push(e.latencyMs);
    this.pending.set(e.sourceId, p);
  };

  async flush(): Promise<void> {
    const entries = [...this.pending];
    this.pending = new Map();
    for (const [id, p] of entries) {
      const avg = p.latency.reduce((a, b) => a + b, 0) / Math.max(1, p.latency.length);
      if (p.ok) await recordSourceResult(this.sql, id, true, avg);
      if (p.fail) await recordSourceResult(this.sql, id, false, avg, p.error);
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
