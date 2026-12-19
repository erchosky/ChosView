import type { Classification } from '@chosview/shared-types';
import { CLASSIFICATION_LABELS } from '@chosview/shared-types';

const BANDS = [
  { from: 0, to: 15, label: 'Esperado', color: 'var(--ok)' },
  { from: 15, to: 35, label: 'Leve', color: 'var(--sev-mild)' },
  { from: 35, to: 60, label: 'Moderado', color: 'var(--sev-moderate)' },
  { from: 60, to: 100, label: 'Significativo', color: 'var(--sev-significant)' },
];

/**
 * Deviation gauge: position = Audience Anomaly Score; the translucent band around the marker widens
 * as confidence drops, so a high score with little data visibly reads as uncertain.
 */
export function ScoreGauge({
  score,
  confidence,
  classification,
}: {
  score: number | null;
  confidence: number;
  classification: Classification;
}) {
  const W = 560;
  const x = (v: number) => 12 + (v / 100) * (W - 24);
  const spread = (1 - confidence) * 30;
  return (
    <figure className="w-full">
      <div className="flex items-baseline gap-3">
        <span className="num text-[3rem] leading-none font-semibold tracking-[-0.03em]">
          {score === null ? '—' : Math.round(score)}
        </span>
        <span className="text-[14px] text-muted">/ 100</span>
        <span className="ml-auto text-right text-[13px] text-muted">
          {CLASSIFICATION_LABELS[classification].es}
          <br />
          confianza {Math.round(confidence * 100)} %
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} 56`}
        className="mt-3 w-full"
        role="img"
        aria-label={`Puntuación ${score ?? 'no calculada'} de 100, confianza ${Math.round(confidence * 100)} por ciento`}
      >
        {BANDS.map((b) => (
          <g key={b.label}>
            <rect
              x={x(b.from)}
              y={14}
              width={x(b.to) - x(b.from) - 2}
              height={10}
              rx={2}
              fill={b.color}
              opacity={0.75}
            />
            <text x={x(b.from)} y={46} fontSize={14} fill="var(--muted)">
              {b.label}
            </text>
          </g>
        ))}
        {score !== null && (
          <g>
            <rect
              x={x(Math.max(0, score - spread))}
              y={8}
              width={Math.max(2, x(Math.min(100, score + spread)) - x(Math.max(0, score - spread)))}
              height={22}
              rx={3}
              fill="var(--text)"
              opacity={0.12}
            />
            <line x1={x(score)} x2={x(score)} y1={4} y2={34} stroke="var(--text)" strokeWidth={2.5} />
          </g>
        )}
      </svg>
      <figcaption className="mt-1 text-[12.5px] text-muted">
        Grado de desviación estadística observada. No es la probabilidad de uso de bots ni un porcentaje de
        espectadores falsos.
      </figcaption>
    </figure>
  );
}
