/**
 * Compact wire format for chart series sent from server components to client charts.
 *
 * Each point as `{ t: '2026-12-19T23:46:36.690Z', v: 1234, stale: false }` costs ~45 bytes in the RSC
 * payload. Packed, time is stored as whole-second deltas from the previous point (usually 2-3 bytes),
 * values as a plain number array, and stale points as a list of indices, which cuts the payload of a
 * long session by ~80%. Second precision is more than enough for charts.
 */
export interface PackedSeries {
  /** Epoch seconds of the first point. */
  t0: number;
  /** Seconds since the previous point (first entry is 0). */
  dt: number[];
  v: number[];
  /** Indices of points flagged as possibly cached. */
  stale?: number[];
}

export function packSeries(rows: readonly { t: Date; v: number; stale?: boolean }[]): PackedSeries {
  const dt: number[] = new Array(rows.length);
  const v: number[] = new Array(rows.length);
  const stale: number[] = [];
  let prev = rows.length ? Math.round(rows[0]!.t.getTime() / 1000) : 0;
  const t0 = prev;
  rows.forEach((r, i) => {
    const s = Math.round(r.t.getTime() / 1000);
    dt[i] = s - prev;
    prev = s;
    v[i] = r.v;
    if (r.stale) stale.push(i);
  });
  return stale.length ? { t0, dt, v, stale } : { t0, dt, v };
}

/** Expands a packed series into ECharts `[epochMs, value]` pairs. */
export function unpackSeries(p: PackedSeries): [number, number][] {
  const out: [number, number][] = new Array(p.v.length);
  let s = p.t0;
  for (let i = 0; i < p.v.length; i++) {
    s += p.dt[i]!;
    out[i] = [s * 1000, p.v[i]!];
  }
  return out;
}

const MIN_GAP_MS = 15 * 60_000;

/**
 * Inserts an empty point where the channel was offline or collection stopped, so the chart breaks the
 * line instead of drawing an audience nobody measured. A gap is 3x the usual spacing, at least 15 min.
 */
export function breakGaps(points: [number, number][]): [number, number | null][] {
  if (points.length < 3) return points;
  const steps = points.slice(1).map((p, i) => p[0] - points[i]![0]);
  const usual = [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)]!;
  const limit = Math.max(MIN_GAP_MS, usual * 3);
  const out: [number, number | null][] = [];
  points.forEach((p, i) => {
    const prev = points[i - 1];
    if (prev && p[0] - prev[0] > limit) out.push([prev[0] + usual, null]);
    out.push(p);
  });
  return out;
}
