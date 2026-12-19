import { z } from 'zod';
import { DEFAULT_SETTINGS, type SettingKey, getSettings, setSetting } from '@chosview/database';
import { db } from '@/lib/server/db';
import { adminMutation } from '@/lib/server/handlers';
import { HttpError } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

const LIMITS: Partial<Record<SettingKey, [number, number]>> = {
  'monitoring.max_active_jobs': [1, 5000],
  'monitoring.visitor_requests_per_hour': [0, 1000],
  'monitoring.default_live_interval_s': [15, 600],
  'monitoring.default_offline_interval_s': [30, 3600],
  'retention.raw_samples_days': [7, 3650],
  'retention.chat_metrics_days': [7, 3650],
  'analysis.live_interval_minutes': [5, 240],
  'alerts.significant_min_confidence': [0, 1],
};

const Body = z.record(z.string(), z.union([z.number(), z.boolean()]));

/** Validates every key first, then writes all of them atomically (no partial updates). */
export const PUT = adminMutation({ action: 'settings.update', body: Body }, async ({ body, actor }) => {
  const entries = Object.entries(body).map(([k, v]) => {
    if (!(k in DEFAULT_SETTINGS)) throw new HttpError(400, `Ajuste desconocido: ${k}`);
    const key = k as SettingKey;
    if (typeof DEFAULT_SETTINGS[key] === 'boolean') {
      if (typeof v !== 'boolean') throw new HttpError(400, `${k} debe ser booleano`);
    } else {
      const [min, max] = LIMITS[key] ?? [0, Number.MAX_SAFE_INTEGER];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
        throw new HttpError(400, `${k} fuera de rango (${min}–${max})`);
    }
    return [key, v] as const;
  });
  await db().begin(async (tx) => {
    for (const [key, v] of entries) await setSetting(tx, key, v, actor);
  });
  return { settings: await getSettings(db()) };
});
