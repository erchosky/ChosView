import Link from 'next/link';
import {
  channelSeries,
  chatMetricsRange,
  getChannelsByIds,
  latestRuns,
  rangeStats,
  isUuid,
  listJobs,
} from '@chosview/database';
import { ComparePicker } from '@/components/ComparePicker';
import { RangePicker } from '@/components/RangePicker';
import { CompareChart } from '@/components/charts';
import { ClassBadge, Empty, Notice, PageHeader, Panel, PlatformMark, channelHref, cx } from '@/components/ui';
import { fmt, nf1, resolveRange } from '@/lib/format';
import { db } from '@/lib/server/db';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Comparador' };

const MODES = {
  abs: { label: 'Espectadores', unit: '' },
  rel: { label: '% de su propia media', unit: ' %' },
  log: { label: 'Índice (inicio = 100)', unit: '' },
} as const;

export default async function Compare({
  searchParams,
}: {
  searchParams: Promise<{ c?: string; range?: string; from?: string; to?: string; mode?: string }>;
}) {
  const sp = await searchParams;
  const ids = (sp.c ?? '').split(',').filter(isUuid).slice(0, 6);
  const mode = (sp.mode && sp.mode in MODES ? sp.mode : 'abs') as keyof typeof MODES;
  const range = resolveRange(sp);
  const sql = db();
  const [channels, jobs] = await Promise.all([getChannelsByIds(sql, ids), listJobs(sql)]);
  // One-click suggestions: channels this instance already records, live ones first.
  const suggestions =
    ids.length < 6
      ? jobs
          .filter((j) => j.status === 'active' && !ids.includes(j.channel_id))
          .sort((a, b) => Number(b.is_live) - Number(a.is_live))
          .slice(0, 8)
      : [];
  const ordered = ids
    .map((id) => channels.find((c) => c.id === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  const rows = await Promise.all(
    ordered.map(async (c) => {
      const span = range.to.getTime() - range.from.getTime();
      const [st, prev, series, chat, run] = await Promise.all([
        rangeStats(sql, c.id, range.from, range.to),
        rangeStats(sql, c.id, new Date(range.from.getTime() - span), range.from),
        channelSeries(sql, c.id, range.from, range.to, 800),
        chatMetricsRange(sql, c.id, range.from, range.to),
        latestRuns(sql, c.id, 1),
      ]);
      const chatMsgs = chat.reduce((s, m) => s + m.messages, 0);
      const chatMinutes = chat.reduce((s, m) => s + m.bucket_seconds, 0) / 60;
      return {
        c,
        st,
        prev,
        series,
        chatPerMin: chatMinutes ? chatMsgs / chatMinutes : null,
        run: run[0] ?? null,
      };
    }),
  );
  const crossPlatform = new Set(ordered.map((c) => c.platform_id)).size > 1;
  const series = rows.map((r) => {
    const mean = r.st.avg ?? 1;
    const first = r.series.find((p) => p.viewers > 0)?.viewers ?? 1;
    return {
      name: r.c.display_name,
      platform: r.c.platform_id,
      points: r.series.map(
        (p) =>
          [
            p.t.toISOString(),
            mode === 'abs'
              ? p.viewers
              : mode === 'rel'
                ? (p.viewers / mean) * 100
                : (p.viewers / first) * 100,
          ] as [string, number],
      ),
    };
  });
  const withChannel = (id: string) => {
    const q = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => Boolean(e[1])));
    q.set('c', [...ids, id].join(','));
    return `/compare?${q}`;
  };
  const modeLink = (m: keyof typeof MODES) => {
    const q = new URLSearchParams({
      ...Object.fromEntries(Object.entries(sp).filter(([, v]) => v)),
      mode: m,
    });
    return (
      <Link
        key={m}
        href={`/compare?${q}`}
        className={cx(
          'h-7 rounded-[4px] px-2.5 text-[13px] leading-7',
          mode === m ? 'bg-surface-2 font-medium text-text' : 'text-muted hover:text-text',
        )}
      >
        {MODES[m].label}
      </Link>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Comparador"
        lead="Compara canales de cualquier plataforma sobre el mismo periodo. Las métricas se calculan con el mismo método para todos; las series pueden normalizarse para comparar dinámicas y no tamaños."
        actions={<RangePicker current={range.key} />}
      />
      <ComparePicker ids={ids} />
      {suggestions.length > 0 && (
        <nav aria-label="Canales monitorizados" className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-muted">Ya los registras:</span>
          {suggestions.map((j) => (
            <Link
              key={j.channel_id}
              href={withChannel(j.channel_id)}
              scroll={false}
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line-strong bg-surface px-2.5 text-[13px] hover:border-accent"
            >
              <PlatformMark platform={j.platform_id} withName={false} />
              {j.display_name}
            </Link>
          ))}
        </nav>
      )}
      {crossPlatform && (
        <Notice tone="warn">
          Estás comparando Twitch y Kick. Cada plataforma define y actualiza su contador de espectadores de
          forma distinta (y no documentan cuándo cuentan visitantes sin sesión, incrustaciones o pestañas en
          segundo plano): las diferencias absolutas pueden deberse a la medición y no a la audiencia.
        </Notice>
      )}
      {ordered.length === 0 ? (
        <Empty title="Añade al menos un canal">
          Búscalo arriba o elige uno de los que ya registras. Solo se comparan muestras recopiladas por
          ChosView en el periodo elegido.
        </Empty>
      ) : (
        <>
          <Panel
            title="Evolución temporal"
            aside={
              <div className="inline-flex rounded-[6px] border border-line-strong p-0.5">
                {(Object.keys(MODES) as (keyof typeof MODES)[]).map(modeLink)}
              </div>
            }
          >
            <CompareChart series={series} unit={MODES[mode].unit} />
          </Panel>
          <Panel title="Métricas normalizadas" pad={false}>
            <div className="overflow-x-auto">
              <table className="data">
                <thead>
                  <tr>
                    <th>Canal</th>
                    <th className="r">Actual</th>
                    <th className="r">Media</th>
                    <th className="r">Pico</th>
                    <th className="r">Crecimiento</th>
                    <th className="r">Horas</th>
                    <th className="r">Coef. variación</th>
                    <th className="r">Mensajes/min por 1.000 esp.</th>
                    <th>Último análisis</th>
                    <th className="r">Cobertura</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ c, st, prev, chatPerMin, run }) => {
                    const growth = st.avg && prev.avg ? (st.avg / prev.avg - 1) * 100 : null;
                    const expected = st.hours_streamed * 60;
                    const coverage = expected > 0 ? Math.min(100, (st.samples / expected) * 100) : null;
                    return (
                      <tr key={c.id}>
                        <td>
                          <Link
                            href={channelHref(c.platform_id, c.login)}
                            className="font-medium hover:underline"
                          >
                            {c.display_name}
                          </Link>
                          <div>
                            <PlatformMark platform={c.platform_id} />
                          </div>
                        </td>
                        <td className="r num">{c.is_live ? fmt(c.last_viewer_count) : 'offline'}</td>
                        <td className="r num">{fmt(st.avg)}</td>
                        <td className="r num">{fmt(st.peak)}</td>
                        <td className="r num">
                          {growth === null ? '—' : `${growth >= 0 ? '+' : ''}${nf1.format(growth)} %`}
                        </td>
                        <td className="r num">{nf1.format(st.hours_streamed)}</td>
                        <td className="r num">{st.cv === null ? '—' : `${nf1.format(st.cv * 100)} %`}</td>
                        <td className="r num">
                          {chatPerMin !== null && st.avg
                            ? nf1.format((chatPerMin / st.avg) * 1000)
                            : 'sin chat'}
                        </td>
                        <td>
                          {run ? (
                            <ClassBadge c={run.classification} />
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td
                          className="r num"
                          title="Muestras recogidas frente a minutos en directo registrados (con muestreo de 1 min)"
                        >
                          {coverage === null ? '—' : `${fmt(coverage)} %`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
          <p className="text-[12.5px] text-muted">
            Crecimiento: media del periodo frente al periodo inmediatamente anterior de la misma duración. Los
            canales con poca cobertura tienen métricas menos fiables.
          </p>
        </>
      )}
    </div>
  );
}
