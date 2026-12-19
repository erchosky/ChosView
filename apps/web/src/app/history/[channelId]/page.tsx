import Link from 'next/link';
import { channelSeries, eventsRange, getChannelById, listSessions, rangeStats } from '@chosview/database';
import { LocalTime } from '@/components/LocalTime';
import { RangePicker } from '@/components/RangePicker';
import { Bars, TraceChart } from '@/components/charts';
import { ButtonLink, Empty, PageHeader, Panel, PlatformMark, Stat, channelHref } from '@/components/ui';
import { duration, fmt, nf1, resolveRange } from '@/lib/format';
import { db } from '@/lib/server/db';
import { packSeries } from '@/lib/trace';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Histórico' };

const EVENT_ES: Record<string, string> = {
  'stream.online': 'Inicio de retransmisión',
  'stream.offline': 'Fin de retransmisión',
  'raid.incoming': 'Raid recibido',
  category_change: 'Cambio de categoría',
  title_change: 'Cambio de título',
  'collector.gap': 'Hueco en la recopilación',
};

export default async function HistoryChannel({
  params,
  searchParams,
}: {
  params: Promise<{ channelId: string }>;
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
}) {
  const { channelId } = await params;
  const sql = db();
  const ch = await getChannelById(sql, channelId);
  if (!ch)
    return <Empty title="Canal no encontrado" action={<ButtonLink href="/history">Volver</ButtonLink>} />;
  const range = resolveRange(await searchParams);
  const [stats, series, sessions, events] = await Promise.all([
    rangeStats(sql, ch.id, range.from, range.to),
    channelSeries(sql, ch.id, range.from, range.to),
    listSessions(sql, ch.id, range.from, range.to, 500),
    eventsRange(sql, ch.id, range.from, range.to, 300),
  ]);
  // Hours streamed per UTC day (calculated from session boundaries).
  const perDay = new Map<string, number>();
  for (const s of sessions) {
    const end = (s.ended_at ?? s.last_sample_at ?? new Date()).getTime();
    for (let t = s.started_at.getTime(); t < end;) {
      const dayEnd = Date.UTC(
        new Date(t).getUTCFullYear(),
        new Date(t).getUTCMonth(),
        new Date(t).getUTCDate() + 1,
      );
      const chunk = Math.min(end, dayEnd) - t;
      const k = new Date(t).toISOString().slice(0, 10);
      perDay.set(k, (perDay.get(k) ?? 0) + chunk / 3600_000);
      t += chunk;
    }
  }
  const days = [...perDay.entries()].sort(([a], [b]) => a.localeCompare(b));

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span>
            Histórico:{' '}
            <Link href={channelHref(ch.platform_id, ch.login)} className="hover:underline">
              {ch.display_name}
            </Link>
          </span>
        }
        meta={<PlatformMark platform={ch.platform_id} />}
        actions={<RangePicker current={range.key} />}
      />
      <Panel title="Resumen del periodo">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Sesiones" value={fmt(stats.sessions)} kind="calculated" />
          <Stat label="Horas retransmitidas" value={nf1.format(stats.hours_streamed)} kind="calculated" />
          <Stat label="Pico" value={fmt(stats.peak)} kind="calculated" />
          <Stat label="Media" value={fmt(stats.avg)} kind="calculated" />
          <Stat label="P10 / P90" value={`${fmt(stats.p10)} / ${fmt(stats.p90)}`} kind="calculated" />
          <Stat label="Horas de visualización" value={fmt(stats.watch_hours_estimated)} kind="estimated" />
        </div>
      </Panel>
      <Panel
        title="Evolución temporal"
        aside={<span>{series.length} puntos (agregados en el servidor si el periodo es largo)</span>}
      >
        {series.length ? (
          <TraceChart
            points={packSeries(series.map((s) => ({ t: s.t, v: s.viewers, stale: s.stale })))}
            height={340}
          />
        ) : (
          <Empty title="Sin muestras en este periodo" />
        )}
      </Panel>
      <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
        <Panel title="Horas retransmitidas por día (UTC)">
          {days.length ? (
            <Bars
              labels={days.map(([d]) => d.slice(5))}
              values={days.map(([, h]) => Math.round(h * 10) / 10)}
              unit=" h"
            />
          ) : (
            <p className="text-[13.5px] text-muted">Sin sesiones.</p>
          )}
        </Panel>
        <Panel title="Eventos registrados" pad={false}>
          {events.length ? (
            <ul className="max-h-[260px] divide-y divide-line overflow-y-auto">
              {events.map((e) => (
                <li key={e.id} className="flex justify-between gap-3 px-4 py-2 text-[13.5px]">
                  <span>{EVENT_ES[e.type] ?? e.type}</span>
                  <span className="shrink-0 text-muted">
                    <LocalTime iso={e.occurred_at.toISOString()} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-4 text-[13.5px] text-muted">Sin eventos.</p>
          )}
        </Panel>
      </div>
      <Panel title="Retransmisiones individuales" pad={false}>
        {sessions.length ? (
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Inicio</th>
                  <th>Categoría</th>
                  <th className="r">Duración</th>
                  <th className="r">Pico</th>
                  <th className="r">Media</th>
                  <th className="r">Muestras</th>
                  <th>Fin detectado por</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="whitespace-nowrap">
                      <LocalTime iso={s.started_at.toISOString()} />
                    </td>
                    <td className="text-text-2">{s.category_name ?? '—'}</td>
                    <td className="r num">
                      {duration(
                        ((s.ended_at ?? s.last_sample_at ?? new Date()).getTime() - s.started_at.getTime()) /
                          60000,
                      )}
                    </td>
                    <td className="r num">{fmt(s.peak_viewers)}</td>
                    <td className="r num">{fmt(s.avg_viewers)}</td>
                    <td className="r num">{fmt(s.sample_count)}</td>
                    <td className="text-[12.5px] text-muted">
                      {s.status === 'live' ? 'en curso' : (s.end_detected_by ?? '—')}
                    </td>
                    <td className="r whitespace-nowrap">
                      <Link
                        className="text-[13px] text-text-2 hover:text-text"
                        href={`/forensics/${ch.id}?session=${s.id}`}
                      >
                        Análisis
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-4">
            <Empty title="Sin retransmisiones en este periodo" />
          </div>
        )}
      </Panel>
    </div>
  );
}
