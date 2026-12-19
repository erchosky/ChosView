import 'server-only';
import type { Platform } from '@chosview/shared-types';
import { PgRateBudget, SourceStatsRecorder } from '@chosview/database';
import { type AdapterSet, PlatformError, createAdapters, platformBudgets } from '@chosview/platform-adapters';
import { db } from './db';

const g = globalThis as unknown as { __chosviewAdapters?: AdapterSet; __chosviewStats?: SourceStatsRecorder };

export function adapters(): AdapterSet {
  if (!g.__chosviewAdapters) {
    const b = platformBudgets(process.env);
    const budget = new PgRateBudget(
      db(),
      {
        twitch: { capacity: b.twitch.capacity, perMinute: b.twitch.perMinute },
        kick: { capacity: b.kick.capacity, perMinute: b.kick.perMinute },
      },
      (platform, retryAfterMs) =>
        new PlatformError(platform, 'rate_limited', 'Límite de peticiones compartido alcanzado', {
          retryAfterMs,
        }),
    );
    g.__chosviewStats = new SourceStatsRecorder(db());
    g.__chosviewAdapters = createAdapters(process.env, budget, (e) => g.__chosviewStats!.record(e));
  }
  return g.__chosviewAdapters;
}

export function adapter(p: Platform) {
  return adapters()[p];
}
