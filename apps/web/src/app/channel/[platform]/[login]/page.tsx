import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import type { PastBroadcast, Platform } from '@chosview/shared-types';
import { PLATFORM_META, PlatformSchema } from '@chosview/shared-types';
import {
  cacheGet,
  cacheSet,
  channelSeries,
  getJobForChannel,
  getLiveSession,
  getWatchEntry,
  latestRuns,
  listSessions,
  rangeStats,
} from '@chosview/database';
import { ChannelActions } from '@/components/ChannelActions';
import { LocalTime } from '@/components/LocalTime';
import { RangePicker } from '@/components/RangePicker';
import { TraceChart } from '@/components/charts';
import { packSeries } from '@/lib/trace';
import {
  Avatar,
  ButtonLink,
  ClassBadge,
  Empty,
  Kind,
  LiveDot,
  Mono,
  Notice,
  Panel,
  PlatformMark,
  Skeleton,
  Stat,
} from '@/components/ui';
import { duration, fmt, nf1, resolveRange } from '@/lib/format';
import { currentUser } from '@/lib/server/auth';
import { resolveChannel } from '@/lib/server/channels';
import { db } from '@/lib/server/db';
import { adapter } from '@/lib/server/platforms';

export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ platform: string; login: string }>;
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { platform, login } = await params;
  return { title: `${decodeURIComponent(login)} (${platform})` };
}

const WARN: Record<string, string> = {
  not_configured:
    'Las credenciales de la plataforma no están configuradas: se muestran los últimos datos guardados.',
  rate_limited: 'La plataforma está limitando peticiones: se muestran los últimos datos guardados.',
  not_found_now:
    'La plataforma ya no devuelve este canal (renombrado, suspendido o eliminado). Se conservan los datos recopilados.',
};

export default async function ChannelPage({ params, searchParams }: Props) {
  const { platform: rawPlatform, login } = await params;
  const p = PlatformSchema.safeParse(rawPlatform);
  if (!p.success) notFound();
  const platform = p.data;
  const r = await resolveChannel(platform, login);
  // Real 404 status for unknown or malformed channels (rendered by ./not-found.tsx).
  if (r.status === 'invalid' || r.status === 'not_found') notFound();
  if (r.status === 'unavailable')
    return (
      <Empty
        title={`${PLATFORM_META[platform].name} no está disponible ahora`}
        action={<ButtonLink href="/status">Ver estado de las fuentes</ButtonLink>}
      >
        {r.code === 'not_configured'
          ? 'Esta instancia no tiene credenciales para la plataforma. El operador debe configurarlas en el archivo .env.'
          : 'La plataforma no respondió correctamente. Inténtalo de nuevo en unos minutos.'}
      </Empty>
    );

  const ch = r.channel;
  const sp = await searchParams;
  const range = resolveRange(sp);
  const span = range.to.getTime() - range.from.getTime();
  const sql = db();
  const [stats, prev, series, sessions, job, watch, liveSession, runs, user] = await Promise.all([
    rangeStats(sql, ch.id, range.from, range.to),
    rangeStats(sql, ch.id, new Date(range.from.getTime() - span), range.from),
    channelSeries(sql, ch.id, range.from, range.to),
    listSessions(sql, ch.id, range.from, range.to, 50),
    getJobForChannel(sql, ch.id),
    getWatchEntry(sql, ch.id),
    getLiveSession(sql, ch.id),
    latestRuns(sql, ch.id, 1),
    currentUser(),
  ]);
  const growth = stats.avg && prev.avg ? stats.avg / prev.avg - 1 : null;

  const a = adapter(platform);
  const simulated = a.simulated;
  const officialKind = simulated ? 'simulated' : 'official';
  const lastRun = runs[0] ?? null;
  const lastSession = sessions[0] ?? null;

  return (
    <div className="space-y-6">
      {r.warning && WARN[r.warning] && <Notice tone="warn">{WARN[r.warning]}</Notice>}
      <header className="flex flex-wrap items-start justify-between gap-5">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar src={ch.avatar_url} name={ch.display_name} platform={platform} size={72} />
          <div className="min-w-0">
            <h1 className="truncate text-[1.85rem] leading-tight font-semibold tracking-[-0.02em]">
              {ch.display_name}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-muted">
              <PlatformMark platform={platform} size="md" />
              <a
                href={PLATFORM_META[platform].channelUrl(ch.login)}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="hover:text-text"
              >
                {ch.login}
              </a>
              <LiveDot live={ch.is_live} />
              {ch.is_live && (
                <span className="num font-semibold text-text">{fmt(ch.last_viewer_count)} espectadores</span>
              )}
            </div>
          </div>
        </div>
        <ChannelActions
          channelId={ch.id}
          platform={platform}
          login={ch.login}
          displayName={ch.display_name}
          avatarUrl={ch.avatar_url}
          jobStatus={job?.status ?? null}
          chatEnabled={job?.chat_enabled ?? false}
          watchlisted={Boolean(watch)}
          admin={user?.role === 'admin' ? { csrf: user.csrf } : null}
          lastSessionId={lastSession?.id ?? null}
        />
      </header>

      {job?.status === 'active' ? (
        <Notice>
          ChosView monitoriza este canal cada {job.live_interval_s} s en directo y cada{' '}
          {job.offline_interval_s} s fuera de directo{job.chat_enabled ? ', con métricas de chat' : ''}.
          {watch && ' Está en el seguimiento permanente con alertas.'}
        </Notice>
      ) : job?.status === 'error' ? (
        <Notice tone="danger">La monitorización está detenida por errores repetidos: {job.last_error}</Notice>
      ) : (
        <Notice>
          Este canal no está monitorizado: las estadísticas solo incluyen las muestras recopiladas
          anteriormente. Pulsa «Monitorizar» para empezar su histórico.
        </Notice>
      )}

      <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-5">
          <Panel title="Estadísticas de audiencia" aside={<RangePicker current={range.key} />}>
            {stats.samples === 0 ? (
              <Empty title="Sin muestras en este periodo">
                {job?.status === 'active'
                  ? 'El canal está monitorizado; las muestras aparecerán cuando esté en directo.'
                  : 'ChosView aún no ha recopilado datos de este canal en el periodo elegido.'}
              </Empty>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
                  <Stat
                    label="Actuales"
                    value={ch.is_live ? fmt(ch.last_viewer_count) : 'offline'}
                    kind={officialKind}
                  />
                  <Stat label="Pico observado" value={fmt(stats.peak)} kind="calculated" />
                  <Stat
                    label="Media"
                    value={fmt(stats.avg)}
                    kind="calculated"
                    sub={
                      growth !== null
                        ? `${growth >= 0 ? '+' : ''}${nf1.format(growth * 100)} % vs periodo anterior`
                        : 'sin periodo anterior'
                    }
                  />
                  <Stat label="Mediana" value={fmt(stats.median)} kind="calculated" />
                  <Stat
                    label="Desviación estándar"
                    value={fmt(stats.stddev)}
                    kind="calculated"
                    sub={stats.cv !== null ? `coef. de variación ${nf1.format(stats.cv * 100)} %` : undefined}
                  />
                  <Stat
                    label="Horas retransmitidas"
                    value={nf1.format(stats.hours_streamed)}
                    kind="calculated"
                    sub={`${stats.sessions} sesiones registradas`}
                  />
                  <Stat
                    label="Horas de visualización"
                    value={fmt(stats.watch_hours_estimated)}
                    kind="estimated"
                    tip="Integración trapezoidal de las muestras; huecos de más de 10 min no se cuentan."
                  />
                  <Stat
                    label="Muestras"
                    value={fmt(stats.samples)}
                    kind="calculated"
                    sub={
                      stats.stale_samples
                        ? `${stats.stale_samples} posiblemente en caché`
                        : 'ninguna marcada en caché'
                    }
                  />
                </div>
                <div className="mt-5">
                  <TraceChart
                    points={packSeries(series.map((s) => ({ t: s.t, v: s.viewers, stale: s.stale })))}
                  />
                </div>
              </>
            )}
          </Panel>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel
              title="Último análisis forense"
              aside={
                <Link className="hover:text-text" href={`/forensics/${ch.id}`}>
                  Abrir
                </Link>
              }
            >
              {lastRun ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-3">
                    <ClassBadge c={lastRun.classification} />
                    <span className="num text-[1.4rem] font-semibold">
                      {lastRun.score === null ? '—' : fmt(lastRun.score)}
                    </span>
                    <span className="text-[13px] text-muted">
                      /100 · confianza {fmt(lastRun.confidence * 100)} %
                    </span>
                  </div>
                  <p className="text-[13px] text-muted">
                    <LocalTime iso={lastRun.created_at.toISOString()} />{' '}
                    {lastRun.provisional && '(provisional)'} con {lastRun.sample_count} muestras. Mide
                    desviación estadística, no uso de bots.
                  </p>
                </div>
              ) : (
                <p className="text-[13.5px] text-muted">
                  Sin análisis todavía. Se ejecuta automáticamente al terminar cada retransmisión
                  monitorizada.
                </p>
              )}
            </Panel>
            <Suspense fallback={<ArchiveFallback />}>
              <ArchivePanel
                platform={platform}
                platformChannelId={ch.platform_channel_id}
                kind={officialKind}
              />
            </Suspense>
          </div>
        </div>
        <Panel title="Información general" className="self-start">
          <dl className="space-y-2.5 text-[13.5px]">
            {[
              ['Identificador público', <Mono key="id">{ch.platform_channel_id}</Mono>, officialKind],
              ['Descripción', ch.description || '—', ch.description ? officialKind : 'unavailable'],
              [
                'Tipo de emisor',
                ch.broadcaster_type || '—',
                ch.broadcaster_type ? officialKind : 'unavailable',
              ],
              [
                'Verificación',
                ch.verified === true ? 'Partner (señal oficial más cercana)' : 'No expuesto por la API',
                ch.verified === null ? 'unavailable' : officialKind,
              ],
              [
                'Fecha de creación',
                ch.platform_created_at ? (
                  <LocalTime key="c" iso={ch.platform_created_at.toISOString()} mode="date" />
                ) : (
                  'No expuesta por la API'
                ),
                ch.platform_created_at ? officialKind : 'unavailable',
              ],
              [
                'Seguidores',
                ch.followers_count !== null
                  ? fmt(ch.followers_count)
                  : platform === 'kick'
                    ? 'Kick no lo expone'
                    : 'Requiere token de usuario',
                ch.followers_count !== null ? officialKind : 'unavailable',
              ],
              ['Categoría', ch.category_name || '—', ch.category_name ? officialKind : 'unavailable'],
              ['Título', ch.title || '—', ch.title ? officialKind : 'unavailable'],
              ['Idioma', ch.language || '—', ch.language ? officialKind : 'unavailable'],
              [
                'Visto por primera vez',
                <LocalTime key="f" iso={ch.first_seen_at.toISOString()} />,
                'calculated',
              ],
            ].map(([k, v, kind]) => (
              <div key={k as string} className="grid grid-cols-[130px_1fr] gap-2">
                <dt className="text-muted">{k}</dt>
                <dd className="flex min-w-0 items-start justify-between gap-2">
                  <span className="min-w-0 break-words text-text-2">{v}</span>
                  <Kind kind={kind as 'official'} />
                </dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>

      <Panel
        title="Retransmisiones recopiladas"
        aside={
          <Link href={`/history/${ch.id}`} className="hover:text-text">
            Histórico completo
          </Link>
        }
        pad={false}
      >
        {sessions.length ? (
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Inicio</th>
                  <th>Título y categoría</th>
                  <th className="r">Duración</th>
                  <th className="r">Pico</th>
                  <th className="r">Media</th>
                  <th className="r">Muestras</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => {
                  const end = s.ended_at ?? s.last_sample_at ?? new Date();
                  return (
                    <tr key={s.id}>
                      <td className="whitespace-nowrap">
                        <LocalTime iso={s.started_at.toISOString()} />{' '}
                        {s.status === 'live' && (
                          <span className="ml-1 text-[12px] text-danger">en directo</span>
                        )}
                      </td>
                      <td className="max-w-[420px]">
                        <div className="truncate text-text-2">{s.title ?? '—'}</div>
                        <div className="text-[12.5px] text-muted">{s.category_name ?? ''}</div>
                      </td>
                      <td className="r num">{duration((end.getTime() - s.started_at.getTime()) / 60000)}</td>
                      <td className="r num">{fmt(s.peak_viewers)}</td>
                      <td className="r num">{fmt(s.avg_viewers)}</td>
                      <td className="r num">{fmt(s.sample_count)}</td>
                      <td className="r">
                        <Link
                          href={`/forensics/${ch.id}?session=${s.id}`}
                          className="text-[13px] text-text-2 hover:text-text"
                        >
                          Análisis
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-4">
            <Empty title="Sin retransmisiones registradas en este periodo" />
          </div>
        )}
      </Panel>
      {liveSession && (
        <p className="text-[12.5px] text-muted">
          Sesión en curso: <Mono>{liveSession.platform_stream_key}</Mono>
        </p>
      )}
    </div>
  );
}

function ArchiveFallback() {
  return (
    <Panel title="Archivo oficial de retransmisiones">
      <div className="space-y-2" aria-busy="true" aria-label="Cargando archivo">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-5/6" />
        <Skeleton className="h-3.5 w-4/6" />
      </div>
    </Panel>
  );
}

/** Streamed separately so a slow platform API never delays the rest of the channel page. */
async function ArchivePanel({
  platform,
  platformChannelId,
  kind,
}: {
  platform: Platform;
  platformChannelId: string;
  kind: 'official' | 'simulated';
}) {
  const archive = await loadArchive(platform, platformChannelId);
  const archiveHours = archive ? archive.reduce((s, v) => s + v.durationSeconds, 0) / 3600 : null;
  const officialKind = kind;
  return (
    <Panel title="Archivo oficial de retransmisiones">
      {archive === null ? (
        <p className="text-[13.5px] text-muted">
          {platform === 'kick'
            ? 'Kick no ofrece un endpoint oficial de retransmisiones pasadas.'
            : 'No disponible.'}
        </p>
      ) : archive.length === 0 ? (
        <p className="text-[13.5px] text-muted">El canal no conserva VODs de retransmisiones pasadas.</p>
      ) : (
        <>
          <p className="mb-2 text-[13.5px] text-text-2">
            {archive.length} VODs, {nf1.format(archiveHours ?? 0)} h en total{' '}
            <Kind kind={officialKind} note="Solo VODs conservados: duraciones, no audiencias históricas." />
          </p>
          <ul className="max-h-[180px] space-y-1 overflow-y-auto text-[13px]">
            {archive.slice(0, 30).map((v) => (
              <li key={v.id} className="flex justify-between gap-3">
                <span className="truncate text-text-2">{v.title}</span>
                <span className="num shrink-0 text-muted">{duration(v.durationSeconds / 60)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

/** Official VOD archive (Twitch only), cached for 6 hours. */
async function loadArchive(platform: Platform, platformChannelId: string): Promise<PastBroadcast[] | null> {
  const a = adapter(platform);
  if (!a.capabilities().features.history?.available) return null;
  const sql = db();
  const key = `videos:${platform}:${platformChannelId}`;
  const cached = await cacheGet<PastBroadcast[]>(sql, key);
  if (cached) return cached;
  const fresh = await a
    .getPastBroadcasts(platformChannelId, { priority: 'interactive', maxWaitMs: 2000 })
    .catch(() => null);
  if (fresh) await cacheSet(sql, key, fresh, 6 * 3600);
  return fresh;
}
