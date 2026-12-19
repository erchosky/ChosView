import { memo } from 'react';

const COLOR = { accent: 'var(--accent)', twitch: 'var(--twitch)', kick: 'var(--kick-ink)' } as const;

/**
 * Lightweight SVG sparkline. Replaces a full ECharts instance per tile, so boards with many channels
 * stay cheap to render and update on every live sample.
 */
export const Sparkline = memo(function Sparkline({
  values,
  height = 36,
  color = 'accent',
  label,
}: {
  values: number[];
  height?: number;
  color?: keyof typeof COLOR;
  label?: string;
}) {
  if (values.length < 2) return null;
  const w = 300;
  const pad = 3;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min || 1;
  const step = w / (values.length - 1);
  const y = (v: number) => pad + (1 - (v - min) / span) * (height - pad * 2);
  let d = '';
  for (let i = 0; i < values.length; i++)
    d += `${i ? 'L' : 'M'}${(i * step).toFixed(1)} ${y(values[i]!).toFixed(1)}`;
  const stroke = COLOR[color];
  return (
    <svg
      viewBox={`0 0 ${w} ${height}`}
      preserveAspectRatio="none"
      className="block w-full overflow-visible"
      style={{ height }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d={`${d}L${w} ${height}L0 ${height}Z`} fill={stroke} opacity={0.08} />
      <path
        d={d}
        fill="none"
        stroke={stroke}
        strokeWidth={1.5}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
});
