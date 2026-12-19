export const nf = new Intl.NumberFormat('es-ES');
export const nf1 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
export const nf2 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
export const pct = new Intl.NumberFormat('es-ES', { style: 'percent', maximumFractionDigits: 0 });
export const pct1 = new Intl.NumberFormat('es-ES', { style: 'percent', maximumFractionDigits: 1 });

export function fmt(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return digits === 0
    ? nf.format(Math.round(n))
    : new Intl.NumberFormat('es-ES', { maximumFractionDigits: digits }).format(n);
}

export function compact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('es-ES', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

export function duration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—';
  // Round first: rounding only the remainder turns 179.6 min into "2 h 60 min".
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h} h ${m.toString().padStart(2, '0')} min` : `${m} min`;
}

export function iso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return typeof d === 'string' ? d : d.toISOString();
}

export const RANGES = {
  '24h': { label: '24 horas', ms: 24 * 3600_000 },
  '7d': { label: '7 días', ms: 7 * 86400_000 },
  '30d': { label: '30 días', ms: 30 * 86400_000 },
  '90d': { label: '90 días', ms: 90 * 86400_000 },
} as const;
export type RangeKey = keyof typeof RANGES | 'custom';

export function resolveRange(sp: { range?: string; from?: string; to?: string }): {
  key: RangeKey;
  from: Date;
  to: Date;
} {
  const now = new Date();
  if (sp.range === 'custom' && sp.from && sp.to) {
    const from = new Date(sp.from);
    const to = new Date(sp.to);
    if (
      Number.isFinite(from.getTime()) &&
      Number.isFinite(to.getTime()) &&
      from < to &&
      to.getTime() - from.getTime() <= 400 * 86400_000
    ) {
      return { key: 'custom', from, to };
    }
  }
  const key = (sp.range && sp.range in RANGES ? sp.range : '7d') as keyof typeof RANGES;
  return { key, from: new Date(now.getTime() - RANGES[key].ms), to: now };
}

/** Request-time clock for server components (kept out of component bodies for purity linting). */
export function serverNow(): number {
  return Date.now();
}
