import { describe, expect, it } from 'vitest';
import { packSeries, unpackSeries, breakGaps } from '../../apps/web/src/lib/trace.ts';

describe('packed chart series', () => {
  it('round-trips points at second precision and keeps stale indices', () => {
    const base = Date.UTC(2026, 11, 19, 20, 0, 0);
    const rows = [
      { t: new Date(base), v: 1200 },
      { t: new Date(base + 60_000 + 400), v: 1250, stale: true },
      { t: new Date(base + 120_000), v: 1250 },
      { t: new Date(base + 600_000 - 300), v: 900 },
    ];
    const packed = packSeries(rows);
    expect(packed.dt).toEqual([0, 60, 60, 480]);
    expect(packed.stale).toEqual([1]);
    expect(unpackSeries(packed)).toEqual([
      [base, 1200],
      [base + 60_000, 1250],
      [base + 120_000, 1250],
      [base + 600_000, 900],
    ]);
  });

  it('does not drift over long series with sub-second jitter', () => {
    const base = Date.UTC(2026, 0, 1);
    const rows = Array.from({ length: 10_080 }, (_, i) => ({
      t: new Date(base + i * 60_000 + (i % 7) * 90),
      v: i,
    }));
    const out = unpackSeries(packSeries(rows));
    expect(out).toHaveLength(rows.length);
    out.forEach(([t, v], i) => {
      expect(Math.abs(t - rows[i]!.t.getTime())).toBeLessThanOrEqual(500);
      expect(v).toBe(i);
    });
    expect(packSeries(rows).stale).toBeUndefined();
  });

  it('handles an empty series', () => {
    expect(unpackSeries(packSeries([]))).toEqual([]);
  });
});

describe('breakGaps', () => {
  const min = 60_000;
  it('breaks the line between sessions and keeps every sample', () => {
    const pts: [number, number][] = [0, 1, 2, 3, 63, 64].map((m) => [m * min, 100 + m]);
    const out = breakGaps(pts);
    expect(out.filter((p) => p[1] === null)).toEqual([[4 * min, null]]);
    expect(out.filter((p) => p[1] !== null)).toEqual(pts);
  });
  it('leaves a continuous trace untouched', () => {
    const pts: [number, number][] = [0, 7, 14, 28].map((m) => [m * min, 1]);
    expect(breakGaps(pts)).toEqual(pts);
  });
});
