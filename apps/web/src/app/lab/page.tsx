import { bucketStates, listDataSources } from '@chosview/database';
import { SourceToggle } from '@/components/AdminForms';
import { LocalTime } from '@/components/LocalTime';
import { Bars } from '@/components/charts';
import { Mono, Notice, PageHeader, Panel, PlatformMark } from '@/components/ui';
import { fmt, nf1 } from '@/lib/format';
import { currentUser } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { cadenceStudy, repeatRunHistogram } from '@/lib/server/queries';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Research Lab' };

const KIND: Record<string, string> = {
  official_api: 'API oficial',
  official_eventsub: 'EventSub oficial',
  official_webhook: 'Webhook oficial',
  official_chat: 'Chat oficial',
  internal: 'Interna',
  experimental: 'Experimental',
  simulated: 'Simulada',
};

export default async function Lab() {
  const sql = db();
  const [sources, cadence, twitchRuns, kickRuns, buckets, user] = await Promise.all([
    listDataSources(sql),
    cadenceStudy(),
    repeatRunHistogram('twitch'),
    repeatRunHistogram('kick'),
    bucketStates(sql),
    currentUser(),
  ]);
  const admin = user?.role === 'admin' ? user : null;
  return (
    <div className="space-y-6">
      <PageHeader
        title="ChosView Research Lab"
        lead="Catálogo documentado de cada fuente de datos y mediciones empíricas sobre cómo se comportan los contadores de las plataformas. Las fuentes oficiales tienen prioridad; los métodos experimentales están separados, desactivados por defecto y nunca alimentan la puntuación pública."
      />
      <Notice>
        Reglas del laboratorio: no se usan credenciales ajenas, no se evade Cloudflare ni ninguna restricción
        de acceso, no se recopila información privada y el funcionamiento principal no depende de endpoints
        internos no autorizados. El procedimiento de investigación (DevTools, Playwright, mitmproxy sobre
        tráfico propio) está documentado en <code>research/README.md</code>.
      </Notice>

      <Panel title="Catálogo de fuentes" pad={false}>
        <div className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Fuente</th>
                <th>Tipo</th>
                <th>Endpoint</th>
                <th>Autenticación</th>
                <th className="r">Refresco</th>
                <th>Fiabilidad</th>
                <th>Limitaciones y condiciones de uso</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => (
                <tr key={s.id}>
                  <td className="min-w-[200px]">
                    <div className="font-medium">{s.name}</div>
                    <div className="flex items-center gap-2 text-[12px] text-muted">
                      {s.platform_id ? <PlatformMark platform={s.platform_id as 'twitch'} /> : 'ChosView'}{' '}
                      <Mono>{s.id}</Mono>
                    </div>
                  </td>
                  <td className={s.experimental ? 'text-warn' : 'text-text-2'}>{KIND[s.kind] ?? s.kind}</td>
                  <td className="max-w-[260px]">
                    {s.http_method && <span className="mr-1 text-[12px] text-muted">{s.http_method}</span>}
                    <Mono>{s.endpoint ?? '—'}</Mono>
                  </td>
                  <td className="max-w-[200px] text-[13px] text-text-2">{s.auth ?? '—'}</td>
                  <td className="r num text-text-2">
                    {s.refresh_hint_seconds ? `${s.refresh_hint_seconds} s` : '—'}
                  </td>
                  <td className="text-text-2">{s.reliability ?? '—'}</td>
                  <td className="max-w-[380px] text-[13px] text-text-2">
                    {s.limitations}
                    {s.terms_notes && <div className="mt-1 text-muted">{s.terms_notes}</div>}
                  </td>
                  <td className="whitespace-nowrap text-[13px]">
                    {admin && s.experimental ? (
                      <SourceToggle id={s.id} enabled={s.enabled} csrf={admin.csrf} />
                    ) : s.enabled ? (
                      'activada'
                    ) : (
                      'desactivada'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Cadencia medida de los contadores (últimos 7 días)"
        aside={<span>Se recalcula cada 5 minutos</span>}
        pad={false}
      >
        {cadence.length ? (
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Plataforma</th>
                  <th>Fuente</th>
                  <th className="r">Muestras</th>
                  <th className="r">Intervalo mediano</th>
                  <th className="r">Valores repetidos</th>
                  <th className="r">Marcadas en caché</th>
                  <th className="r">Latencia p50 / p95</th>
                </tr>
              </thead>
              <tbody>
                {cadence.map((c) => (
                  <tr key={`${c.platform_id}:${c.source_id}`}>
                    <td>
                      <PlatformMark platform={c.platform_id} />
                    </td>
                    <td>
                      <Mono>{c.source_id}</Mono>
                    </td>
                    <td className="r num">{fmt(c.samples)}</td>
                    <td className="r num">
                      {c.median_interval_s === null ? '—' : `${fmt(c.median_interval_s)} s`}
                    </td>
                    <td className="r num">
                      {c.repeat_fraction === null ? '—' : `${nf1.format(c.repeat_fraction * 100)} %`}
                    </td>
                    <td className="r num">
                      {c.stale_fraction === null ? '—' : `${nf1.format(c.stale_fraction * 100)} %`}
                    </td>
                    <td className="r num">
                      {fmt(c.p50_latency_ms)} / {fmt(c.p95_latency_ms)} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="p-4 text-[13.5px] text-muted">
            Sin muestras recientes. Las mediciones aparecen cuando el recopilador monitoriza canales en
            directo.
          </p>
        )}
        <p className="border-t border-line px-4 py-2.5 text-[12.5px] text-muted">
          Un porcentaje alto de valores idénticos consecutivos indica que el contador se refresca con menos
          frecuencia que nuestro muestreo (caché del lado de la plataforma). Esas muestras se marcan y se
          excluyen de las pruebas de dinámica.
        </p>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        {(
          [
            ['twitch', twitchRuns],
            ['kick', kickRuns],
          ] as const
        ).map(([p, runs]) => (
          <Panel
            key={p}
            title={
              <span className="flex items-center gap-2">
                Duración de valores congelados <PlatformMark platform={p} />
              </span>
            }
          >
            {runs.length ? (
              <Bars
                labels={runs.map((r) => (r.run_len >= 10 ? '10+' : String(r.run_len)))}
                values={runs.map((r) => r.n)}
              />
            ) : (
              <p className="text-[13.5px] text-muted">Sin datos.</p>
            )}
            <p className="mt-1 text-[12.5px] text-muted">
              Número de rachas según cuántas muestras seguidas repitieron exactamente el mismo valor.
            </p>
          </Panel>
        ))}
      </div>

      <Panel title="Presupuesto de peticiones compartido">
        {buckets.length ? (
          <ul className="space-y-2 text-[13.5px]">
            {buckets.map((b) => (
              <li key={b.key} className="flex flex-wrap items-center gap-3">
                <Mono>{b.key}</Mono>
                <span className="num">
                  {fmt(b.tokens)} / {fmt(b.capacity)} puntos, recarga {nf1.format(b.refill_per_s * 60)}/min
                </span>
                {b.blocked_until && b.blocked_until > new Date() && (
                  <span className="text-warn">
                    bloqueado hasta <LocalTime iso={b.blocked_until.toISOString()} mode="time" />
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13.5px] text-muted">Aún no se ha hecho ninguna petición a las plataformas.</p>
        )}
        <p className="mt-2 text-[12.5px] text-muted">
          Todos los procesos (web y recopiladores) comparten este presupuesto en PostgreSQL. El trabajo en
          segundo plano deja un 20 % de reserva para las búsquedas de los visitantes.
        </p>
      </Panel>
    </div>
  );
}
