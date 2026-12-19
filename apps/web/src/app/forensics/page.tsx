import Link from 'next/link';
import { CLASSIFICATIONS, CLASSIFICATION_LABELS, type Classification } from '@chosview/shared-types';
import { LocalTime } from '@/components/LocalTime';
import { Avatar, ClassBadge, Empty, PageHeader, Panel, PlatformMark, cx } from '@/components/ui';
import { fmt } from '@/lib/format';
import { recentRuns } from '@/lib/server/queries';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Análisis forense' };

const PAGE_SIZE = 50;

export default async function ForensicsIndex({
  searchParams,
}: {
  searchParams: Promise<{ c?: string; final?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const classification = (CLASSIFICATIONS as readonly string[]).includes(sp.c ?? '')
    ? (sp.c as Classification)
    : undefined;
  const page = Math.min(1000, Math.max(1, Math.trunc(Number(sp.page)) || 1));
  // One extra row tells whether there is a next page without a separate count query.
  const rows = await recentRuns(PAGE_SIZE + 1, {
    finalOnly: sp.final === '1',
    classification,
    perSession: true,
    offset: (page - 1) * PAGE_SIZE,
  });
  const filtered = rows.slice(0, PAGE_SIZE);
  const hasNext = rows.length > PAGE_SIZE;
  const pageHref = (n: number) => {
    const q = new URLSearchParams();
    if (classification) q.set('c', classification);
    if (sp.final === '1') q.set('final', '1');
    if (n > 1) q.set('page', String(n));
    const s = q.toString();
    return s ? `/forensics?${s}` : '/forensics';
  };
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
      {(page > 1 || hasNext) && (
        <nav aria-label="Paginación" className="mt-4 flex items-center justify-between text-[13.5px]">
          {page > 1 ? (
            <Link href={pageHref(page - 1)} className="text-text-2 hover:text-text">
              ← Más recientes
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">Página {page}</span>
          {hasNext ? (
            <Link href={pageHref(page + 1)} className="text-text-2 hover:text-text">
              Más antiguos →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
