import { listKnownChannels, listReports, recentSessionsFor } from '@chosview/database';
import { LocalTime } from '@/components/LocalTime';
import { ReportForm } from '@/components/ReportForm';
import { Mono, PageHeader, Panel } from '@/components/ui';
import { db } from '@/lib/server/db';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Informes' };

export default async function Reports({
  searchParams,
}: {
  searchParams: Promise<{ channel?: string; session?: string }>;
}) {
  const sp = await searchParams;
  const sql = db();
  const chans = (
    await listKnownChannels(sql, {
      platform: 'all',
      liveOnly: false,
      monitoredOnly: false,
      q: '',
      sort: 'recent',
      limit: 200,
      offset: 0,
    })
  ).filter((c) => c.samples > 0);
  const byChannel = await recentSessionsFor(
    sql,
    chans.map((c) => c.id),
    40,
  );
  const withSessions = chans.map((c) => ({
    id: c.id,
    label: `${c.display_name} (${c.platform_id})`,
    sessions: (byChannel.get(c.id) ?? []).map((s) => ({
      id: s.id,
      label: `${s.started_at.toISOString().slice(0, 16).replace('T', ' ')} UTC, ${s.category_name ?? 'sin categoría'}`,
    })),
  }));
  const reports = await listReports(sql, 100);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Informes"
        lead="Informes técnicos con resumen, estadísticas, gráfica, cronología de anomalías, metodología, fuentes, limitaciones y conclusiones. El JSON incluye la petición exacta al motor para reproducir el análisis con la misma versión del algoritmo."
      />
      <Panel title="Generar informe">
        <ReportForm channels={withSessions} preset={sp} />
      </Panel>
      <Panel title="Informes generados" pad={false}>
        {reports.length ? (
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Generado</th>
                  <th>Canal</th>
                  <th>Formato</th>
                  <th>Algoritmo</th>
                  <th>SHA-256 del archivo</th>
                  <th className="r">Tamaño</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">
                      <LocalTime iso={r.created_at.toISOString()} />
                    </td>
                    <td>
                      {r.login} <span className="text-muted">({r.platform_id})</span>
                    </td>
                    <td className="uppercase">{r.format}</td>
                    <td className="font-mono text-[12px]">{r.algorithm_version ?? '—'}</td>
                    <td>
                      <Mono className="text-muted">{r.content_hash.slice(0, 24)}…</Mono>
                    </td>
                    <td className="r num">{Math.round(r.byte_size / 1024)} KB</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="p-4 text-[13.5px] text-muted">Todavía no se ha generado ningún informe.</p>
        )}
      </Panel>
    </div>
  );
}
