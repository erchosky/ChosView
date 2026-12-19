import Link from 'next/link';
import { CLASSIFICATIONS, CLASSIFICATION_LABELS } from '@chosview/shared-types';
import { LocalTime } from '@/components/LocalTime';
import { Avatar, ClassBadge, Empty, PageHeader, Panel, PlatformMark, cx } from '@/components/ui';
import { fmt } from '@/lib/format';
import { recentRuns } from '@/lib/server/queries';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Análisis forense' };

export default async function ForensicsIndex({
  searchParams,
}: {
  searchParams: Promise<{ c?: string; final?: string }>;
}) {
  const sp = await searchParams;
  const runs = await recentRuns(200, { finalOnly: sp.final === '1' });
  const filtered =
    sp.c && (CLASSIFICATIONS as readonly string[]).includes(sp.c)
      ? runs.filter((r) => r.classification === sp.c)
      : runs;
  const chip = (href: string, label: string, on: boolean) => (
    <Link
      key={href}
      href={href}
      className={cx(
        'rounded-full border px-2.5 py-0.5 text-[13px]',
        on ? 'border-accent bg-accent-soft text-text' : 'border-line-strong text-muted hover:text-text',
      )}
    >
      {label}
    </Link>
  );
  return (
    <div>
      <PageHeader
        title="Análisis forense"
        lead="Cada retransmisión monitorizada se analiza al terminar (y de forma provisional durante el directo). Abre un análisis para ver la traza, los hallazgos y su registro de evidencias."
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {chip('/forensics', 'Todas', !sp.c && sp.final !== '1')}
        {chip('/forensics?final=1', 'Solo definitivos', sp.final === '1' && !sp.c)}
        {CLASSIFICATIONS.map((c) => chip(`/forensics?c=${c}`, CLASSIFICATION_LABELS[c].es, sp.c === c))}
      </div>
      <Panel pad={false}>
        {filtered.length ? (
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Canal</th>
                  <th>Analizado</th>
                  <th>Clasificación</th>
                  <th className="r">Puntuación</th>
                  <th className="r">Confianza</th>
                  <th className="r">Muestras</th>
                  <th className="r">Hallazgos</th>
                  <th>Algoritmo</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link
                        href={`/forensics/${r.channel_id}${r.session_id ? `?session=${r.session_id}` : ''}`}
                        className="flex items-center gap-2.5 hover:underline"
                      >
                        <Avatar src={r.avatar_url} name={r.display_name} platform={r.platform_id} size={26} />
                        <span className="font-medium whitespace-nowrap">{r.display_name}</span>
                        <PlatformMark platform={r.platform_id} withName={false} />
                      </Link>
                    </td>
                    <td className="whitespace-nowrap text-text-2">
                      <LocalTime iso={r.created_at.toISOString()} />{' '}
                      {r.provisional && <span className="text-[12px] text-muted">provisional</span>}
                    </td>
                    <td>
                      <ClassBadge c={r.classification} />
                    </td>
                    <td className="r num">{r.score === null ? '—' : fmt(r.score)}</td>
                    <td className="r num">{fmt(r.confidence * 100)} %</td>
                    <td className="r num">{fmt(r.sample_count)}</td>
                    <td className="r num">{r.anomalies}</td>
                    <td className="font-mono text-[12px] text-muted">{r.algorithm_version}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-4">
            <Empty title="No hay análisis con este filtro">
              Monitoriza canales desde su ficha; el análisis se ejecuta automáticamente al terminar cada
              retransmisión.
            </Empty>
          </div>
        )}
      </Panel>
    </div>
  );
}
