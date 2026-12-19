import { bucketStates, listDataSources, listHeartbeats, queueStats } from '@chosview/database';
import { LocalTime } from '@/components/LocalTime';
import { Mono, PageHeader, Panel, PlatformMark, cx } from '@/components/ui';
import { fmt, serverNow } from '@/lib/format';
import { db } from '@/lib/server/db';
import { engineHealth } from '@/lib/server/engine';
import { credentialStatus } from '@/lib/server/env';
import { adapters } from '@/lib/server/platforms';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Estado de las fuentes y APIs' };

function Dot({ state }: { state: 'ok' | 'warn' | 'bad' | 'off' }) {
  const c =
    state === 'ok'
      ? 'bg-ok'
      : state === 'warn'
        ? 'bg-warn'
        : state === 'bad'
          ? 'bg-danger'
          : 'bg-line-strong';
  return <span aria-hidden className={cx('inline-block size-2 rounded-full', c)} />;
}

export default async function Status() {
  const sql = db();
  const [sources, beats, queue, buckets, engine] = await Promise.all([
    listDataSources(sql),
    listHeartbeats(sql),
    queueStats(sql),
    bucketStates(sql),
    engineHealth(),
  ]);
  let dbOk = true;
  try {
    await sql`SELECT 1`;
  } catch {
    dbOk = false;
  }
  const creds = credentialStatus();
  const a = adapters();
  const collectors = beats.filter((b) => b.service === 'collector');
  const collectorAlive = collectors.some((c) => serverNow() - c.last_seen.getTime() < 90_000);
  const sourceState = (s: (typeof sources)[number]): 'ok' | 'warn' | 'bad' | 'off' => {
    if (!s.enabled) return 'off';
    if (s.consecutive_failures >= 5) return 'bad';
    if (s.consecutive_failures > 0) return 'warn';
    return s.last_success_at ? 'ok' : 'off';
  };
  const credRows: [string, boolean, string][] = [
    ['Twitch: aplicación (client credentials)', creds.twitchApp, 'Búsqueda, perfiles, directos, archivo'],
    ['Twitch: token de usuario', creds.twitchUserToken, 'Total de seguidores'],
    ['Twitch: chat autenticado', creds.twitchChat, 'Métricas de chat agregadas'],
    ['Twitch: EventSub webhooks', creds.twitchEventSub, 'Inicio/fin y raids en tiempo real'],
    ['Kick: aplicación (client credentials)', creds.kickApp, 'Perfiles y directos'],
    ['Kick: webhooks', creds.kickWebhooks, 'Estado del directo y chat'],
    ['Secreto del motor forense', creds.engineToken, 'Autenticación web/recopilador ↔ motor'],
    ['Sal criptográfica', creds.hashSalt, 'Anonimización de IPs y del chat'],
    ['Webhook de alertas', creds.alertWebhook, 'Envío externo de alertas'],
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Estado de las fuentes y APIs"
        lead="Salud de los servicios de ChosView y de cada fuente de datos. Solo se indica si cada credencial existe; sus valores nunca salen del servidor."
      />
      <div className="grid gap-5 md:grid-cols-3">
        <Panel title="Base de datos">
          <p className="flex items-center gap-2">
            <Dot state={dbOk ? 'ok' : 'bad'} /> {dbOk ? 'PostgreSQL accesible' : 'Sin conexión'}
          </p>
        </Panel>
        <Panel title="Motor forense">
          <p className="flex items-center gap-2">
            <Dot state={engine.ok ? 'ok' : 'bad'} />{' '}
            {engine.ok ? `Operativo (${engine.latencyMs} ms)` : 'No responde'}
          </p>
          {engine.algorithm_version && (
            <p className="mt-1 text-[13px] text-muted">
              Algoritmo <Mono>{engine.algorithm_version}</Mono>
            </p>
          )}
        </Panel>
        <Panel title="Recopilador">
          <p className="flex items-center gap-2">
            <Dot state={collectorAlive ? 'ok' : 'bad'} />{' '}
            {collectorAlive ? `${collectors.length} instancia(s) activa(s)` : 'Sin latido reciente'}
          </p>
          {collectors[0] && (
            <p className="mt-1 text-[13px] text-muted">
              Último latido <LocalTime iso={collectors[0].last_seen.toISOString()} relative />
            </p>
          )}
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Credenciales configuradas" pad={false}>
          <table className="data">
            <tbody>
              {credRows.map(([k, ok, what]) => (
                <tr key={k}>
                  <td className="flex items-center gap-2">
                    <Dot state={ok ? 'ok' : 'off'} /> {k}
                  </td>
                  <td className="text-[13px] text-muted">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {creds.simulated && (
            <p className="border-t border-line px-4 py-2.5 text-[13px] text-danger">
              Modo simulado activo: los adaptadores reales están desactivados.
            </p>
          )}
        </Panel>
        <Panel title="Capacidades por plataforma">
          <div className="space-y-4">
            {[a.twitch.capabilities(), a.kick.capabilities()].map((c) => (
              <div key={c.platform}>
                <PlatformMark platform={c.platform} size="md" />
                <ul className="mt-1.5 space-y-1 text-[13px]">
                  {Object.entries(c.features).map(([k, f]) => (
                    <li key={k} className="flex gap-2">
                      <Dot state={f.available ? 'ok' : 'off'} />
                      <span className="text-text-2">{f.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Panel title="Fuentes de datos" pad={false}>
        <div className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Fuente</th>
                <th className="r">Peticiones</th>
                <th className="r">Latencia media</th>
                <th>Último éxito</th>
                <th>Último error</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => (
                <tr key={s.id}>
                  <td>
                    <span className="flex items-center gap-2">
                      <Dot state={sourceState(s)} /> {s.name}
                    </span>
                    <Mono className="text-muted">{s.id}</Mono>
                  </td>
                  <td className="r num">{fmt(Number(s.request_count))}</td>
                  <td className="r num">{s.avg_latency_ms === null ? '—' : `${fmt(s.avg_latency_ms)} ms`}</td>
                  <td className="whitespace-nowrap text-text-2">
                    {s.last_success_at ? <LocalTime iso={s.last_success_at.toISOString()} relative /> : '—'}
                  </td>
                  <td className="max-w-[340px] text-[13px] text-muted">
                    {s.last_error ? (
                      <>
                        <LocalTime iso={s.last_error_at?.toISOString()} relative />: {s.last_error}{' '}
                        {s.consecutive_failures > 0 && `(${s.consecutive_failures} seguidos)`}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Cola de tareas (24 h)" pad={false}>
          {queue.length ? (
            <table className="data">
              <tbody>
                {queue.map((q) => (
                  <tr key={`${q.kind}:${q.status}`}>
                    <td>
                      <Mono>{q.kind}</Mono>
                    </td>
                    <td>{q.status}</td>
                    <td className="r num">{q.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="p-4 text-[13.5px] text-muted">Cola vacía.</p>
          )}
        </Panel>
        <Panel title="Presupuesto de peticiones">
          {buckets.length ? (
            <ul className="space-y-1.5 text-[13.5px]">
              {buckets.map((b) => (
                <li key={b.key}>
                  <Mono>{b.key}</Mono>:{' '}
                  <span className="num">
                    {fmt(b.tokens)} / {fmt(b.capacity)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13.5px] text-muted">Sin actividad todavía.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
