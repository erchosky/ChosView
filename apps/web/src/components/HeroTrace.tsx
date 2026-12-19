/** Static SVG trace of real collected samples (no data → nothing is drawn; never synthetic). */
export function HeroTrace({ values }: { values: number[] }) {
  if (values.length < 10) return null;
  const w = 1200;
  const h = 220;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = Math.max(1, max - min);
  const pts = values
    .map(
      (v, i) =>
        `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 16 - ((v - min) / span) * (h - 40)).toFixed(1)}`,
    )
    .join(' ');
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[34%] w-full opacity-60"
      aria-hidden
    >
      <polyline
        points={pts}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="1.6"
        vectorEffect="non-scaling-stroke"
        className="trace-draw"
        style={{ ['--len' as string]: 4000 }}
      />
    </svg>
  );
}
