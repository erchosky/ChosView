import Link from 'next/link';
import { listJobs } from '@chosview/database';
import { HeroTrace } from '@/components/HeroTrace';
import { LocalTime } from '@/components/LocalTime';
import { SearchConsole } from '@/components/SearchConsole';
import { Avatar, ClassBadge, Empty, Panel, PlatformMark, channelHref } from '@/components/ui';
import { compact, fmt } from '@/lib/format';
import { db } from '@/lib/server/db';
import { adapters } from '@/lib/server/platforms';
import { globalCounts, recentRuns, recentSamples } from '@/lib/server/queries';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const liveP = listJobs(db()).then((jobs) =>
    jobs.filter((j) => j.status === 'active' && j.is_live).slice(0, 8),
  );
  // The hero trace only needs the first live channel: fetch it as soon as the job list arrives,
  // in parallel with the other queries instead of after all of them.
  const traceP = liveP.then(async (l) =>
    l[0] ? (await recentSamples(l[0].channel_id, 240)).map((s) => s.v) : [],
  );
  const [live, trace, runs, counts] = await Promise.all([
    liveP,
    traceP,
    recentRuns(8, { perSession: true }),
    globalCounts(),
  ]);
  const lead = live[0];
  const a = adapters();
  const caps = [a.twitch.capabilities(), a.kick.capabilities()];

  return (
    <div className="space-y-8">
      <section className="trace-grid relative -mx-4 overflow-visible rounded-none border-y border-line px-4 pt-12 pb-28 lg:mx-0 lg:rounded-[14px] lg:border lg:px-10">
        <HeroTrace values={trace} />
        <div className="relative z-10 max-w-[760px]">
          <h1 className="text-[2.35rem] leading-[1.08] font-semibold tracking-[-0.025em] text-balance sm:text-[2.9rem]">
            Investiga la audiencia de cualquier canal de Twitch o Kick.
          </h1>
          <p className="mt-3 max-w-[60ch] text-[16px] text-text-2">
            Busca un streamer, consulta sus datos públicos oficiales y empieza a registrar su audiencia.
            ChosView señala y explica desviaciones estadísticas; no acusa a nadie de usar bots.
          </p>
          <div className="mt-7">
            <SearchConsole variant="hero" autoFocus />
          </div>
          {lead && (
            <p className="mt-4 text-[13px] text-muted">
              Traza de fondo: últimas 4 h de{' '}
              <Link
                className="text-text-2 underline decoration-line-strong underline-offset-2 hover:text-text"
                href={channelHref(lead.platform_id, lead.login)}
              >
                {lead.display_name}
              </Link>
              , muestras reales recopiladas por esta instancia.
            </p>
          )}
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <Panel
          title="En directo bajo seguimiento"
          aside={
            <Link href="/live" className="hover:text-text">
              Ver monitorización
            </Link>
          }
          pad={false}
        >
          {live.length ? (
            <ul className="divide-y divide-line">
              {live.map((j) => (
                <li key={j.id}>
                  <Link
                    href={channelHref(j.platform_id, j.login)}
                    className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2"
                  >
                    <Avatar src={j.avatar_url} name={j.display_name} platform={j.platform_id} size={32} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{j.display_name}</div>
                      <PlatformMark platform={j.platform_id} />
                    </div>
                    <span className="num text-[15px] font-semibold">{fmt(j.last_viewer_count)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="p-4">
              <Empty title="Ningún canal monitorizado está en directo">
                Busca un canal y pulsa «Monitorizar» para que ChosView empiece a registrar su audiencia aunque
                cierres el navegador.
              </Empty>
            </div>
          )}
        </Panel>

        <Panel
          title="Análisis recientes"
          aside={
            <Link href="/forensics" className="hover:text-text">
              Análisis forense
            </Link>
          }
          pad={false}
        >
          {runs.length ? (
            <ul className="divide-y divide-line">
              {runs.map((r) => (
                <li key={r.id}>
                  <Link
                    href={`/forensics/${r.channel_id}${r.session_id ? `?session=${r.session_id}` : ''}`}
                    className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{r.display_name}</div>
                      <div className="text-[12.5px] text-muted">
                        <LocalTime iso={r.created_at.toISOString()} relative />{' '}
                        {r.provisional ? '(provisional, en directo)' : ''}
                      </div>
                    </div>
                    <ClassBadge c={r.classification} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="p-4">
              <Empty title="Todavía no hay análisis">
                Cuando una retransmisión monitorizada termina, el motor forense la analiza automáticamente.
              </Empty>
            </div>
          )}
        </Panel>
      </div>

      <section aria-label="Cobertura de esta instancia" className="grid gap-5 md:grid-cols-[1fr_1.4fr]">
        <Panel title="Lo que esta instancia ha registrado">
          <dl className="grid grid-cols-2 gap-4">
            {[
              ['Canales conocidos', counts.channels],
              ['Monitorizados', counts.monitored],
              ['Retransmisiones', counts.sessions],
              ['Muestras', counts.samples],
            ].map(([k, v]) => (
              <div key={k as string}>
                <dt className="text-[13px] text-muted">{k}</dt>
                <dd className="num text-[1.3rem] font-semibold">{compact(v as number)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-[12.5px] text-muted">
            El histórico de cada canal empieza cuando ChosView comienza a recopilarlo.
          </p>
        </Panel>
        <Panel
          title="Fuentes disponibles"
          aside={
            <Link href="/status" className="hover:text-text">
              Estado detallado
            </Link>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {caps.map((c) => (
              <div key={c.platform}>
                <div className="mb-1.5 flex items-center gap-2">
                  <PlatformMark platform={c.platform} size="md" />
                  {c.simulated && <span className="text-[12px] text-danger">simulado</span>}
                  {!c.configured && <span className="text-[12px] text-warn">sin credenciales</span>}
                </div>
                <ul className="space-y-1 text-[13px]">
                  {Object.entries(c.features).map(([k, f]) => (
                    <li key={k} className="flex gap-2" title={f.reason}>
                      <span aria-hidden className={f.available ? 'text-ok' : 'text-muted'}>
                        {f.available ? '●' : '○'}
                      </span>
                      <span className={f.available ? 'text-text-2' : 'text-muted'}>{FEATURE[k] ?? k}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
      </section>
    </div>
  );
}

const FEATURE: Record<string, string> = {
  search: 'Búsqueda',
  profile: 'Perfil público',
  live: 'Espectadores en directo',
  history: 'Archivo de retransmisiones',
  followers: 'Seguidores',
};
