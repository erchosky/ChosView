import Link from 'next/link';
import type { Finding } from '@chosview/shared-types';
import {
  anomaliesForRun,
  chatMetricsForSession,
  eventsForSession,
  getChannelById,
  getSession,
  latestRunForSession,
  latestRuns,
  listSessions,
  sessionSamples,
} from '@chosview/database';
import { AnalyzeButton } from '@/components/AnalyzeButton';
import { LedgerVerify } from '@/components/LedgerVerify';
import { LocalTime } from '@/components/LocalTime';
import { ScoreGauge } from '@/components/ScoreGauge';
import { TraceChart } from '@/components/charts';
import {
  Avatar,
  ButtonLink,
  ClassBadge,
  Empty,
  Mono,
  Notice,
  PageHeader,
  Panel,
  PlatformMark,
  channelHref,
  cx,
} from '@/components/ui';
import { duration, fmt, nf2, serverNow } from '@/lib/format';
import { db } from '@/lib/server/db';
import { packSeries } from '@/lib/trace';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Análisis forense' };

const KIND_LABEL: Record<string, { label: string; cls: string; tip: string }> = {
  observation: {
    label: 'Observación',
    cls: 'border-ok/40 text-ok',
    tip: 'Hecho medido directamente en los datos.',
  },
  inference: {
    label: 'Inferencia',
    cls: 'border-[var(--sev-moderate)]/50 text-[var(--sev-moderate)]',
    tip: 'Conclusión estadística a partir de las observaciones.',
  },
  hypothesis: {
    label: 'Hipótesis',
    cls: 'border-line-strong text-muted',
    tip: 'Posible explicación no confirmada; método experimental.',
  },
};

const EVENT_LABEL: Record<string, string> = {
  'stream.online': 'inicio',
  'stream.offline': 'fin',
  'raid.incoming': 'raid',
  category_change: 'categoría',
  'collector.gap': 'hueco',
};

export default async function ForensicsChannel({
  params,
  searchParams,
}: {
  params: Promise<{ channelId: string }>;
  searchParams: Promise<{ session?: string }>;
}) {
  const { channelId } = await params;
  const sp = await searchParams;
  const sql = db();
  const ch = await getChannelById(sql, channelId);
  if (!ch)
    return <Empty title="Canal no encontrado" action={<ButtonLink href="/forensics">Volver</ButtonLink>} />;
  const [sessions, requested] = await Promise.all([
    listSessions(sql, ch.id, new Date(serverNow() - 365 * 86400_000), new Date(), 60),
    sp.session ? getSession(sql, sp.session) : null,
  ]);
  let session = requested;
  if (session && session.channel_id !== ch.id) session = null;
  if (!session) session = sessions.find((s) => s.status === 'ended') ?? sessions[0] ?? null;
  const run = session
    ? await latestRunForSession(sql, session.id)
    : ((await latestRuns(sql, ch.id, 1))[0] ?? null);
  const [samples, chat, events, ledger] = await Promise.all([
    session ? sessionSamples(sql, session.id) : Promise.resolve([]),
    session ? chatMetricsForSession(sql, session.id) : Promise.resolve([]),
    session ? eventsForSession(sql, session.id) : Promise.resolve([]),
    run ? anomaliesForRun(sql, run.id) : Promise.resolve([]),
  ]);
  const res = run?.result ?? null;
  const findings: Finding[] = res
    ? [...res.findings].sort((a, b) => a.window_start.localeCompare(b.window_start))
    : [];
  const ledgerByKey = new Map(ledger.map((l) => [`${l.detector}|${l.window_start.toISOString()}`, l]));
  const bands = findings
    .filter((f) => f.severity > 0)
    .map((f, i) => ({
      start: f.window_start,
      end: f.window_end,
      severity: f.severity * (f.validated ? 1 : 0.3),
      label: f.title,
      index: i + 1,
    }));

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <Avatar src={ch.avatar_url} name={ch.display_name} platform={ch.platform_id} size={40} />
            <span>
              Análisis forense:{' '}
              <Link href={channelHref(ch.platform_id, ch.login)} className="hover:underline">
                {ch.display_name}
              </Link>
            </span>
          </span>
        }
        meta={
          <>
            <PlatformMark platform={ch.platform_id} />
            {session && (
              <span>
                Sesión del <LocalTime iso={session.started_at.toISOString()} /> (
                {duration(
                  ((session.ended_at ?? session.last_sample_at ?? new Date()).getTime() -
                    session.started_at.getTime()) /
                    60000,
                )}
                {session.status === 'live' ? ', en directo' : ''})
              </span>
            )}
          </>
        }
        actions={
          <>
            {session && <AnalyzeButton sessionId={session.id} />}
            {session && (
              <ButtonLink href={`/reports?channel=${ch.id}&session=${session.id}`}>
                Exportar informe
              </ButtonLink>
            )}
          </>
        }
      />

      {sessions.length > 1 && (
        <nav aria-label="Sesiones" className="-mt-2 flex gap-1.5 overflow-x-auto pb-1">
          {sessions.slice(0, 20).map((s) => (
            <Link
              key={s.id}
              href={`/forensics/${ch.id}?session=${s.id}`}
              className={cx(
                'shrink-0 rounded-[6px] border px-2.5 py-1 text-[12.5px]',
                s.id === session?.id
                  ? 'border-accent bg-accent-soft text-text'
                  : 'border-line text-muted hover:text-text',
              )}
            >
              <LocalTime iso={s.started_at.toISOString()} mode="short" />
            </Link>
          ))}
        </nav>
      )}

      {!session ? (
        <Empty
          title="Este canal aún no tiene retransmisiones registradas"
          action={
            <ButtonLink href={channelHref(ch.platform_id, ch.login)}>Ir a la ficha y monitorizar</ButtonLink>
          }
        />
      ) : !run || !res ? (
        <Notice>
          Esta sesión todavía no tiene análisis.{' '}
          {session.status === 'live'
            ? 'Durante el directo se generan análisis provisionales periódicamente.'
            : 'Pulsa «Reanalizar» para encolarlo.'}
        </Notice>
      ) : (
        <>
          {run.provisional && (
            <Notice tone="warn">
              Análisis provisional calculado durante el directo. Los hallazgos provisionales no se añaden al
              registro de evidencias hasta el análisis final.
            </Notice>
          )}
          <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
            <Panel title="Audience Anomaly Score">
              <ScoreGauge score={res.score} confidence={res.confidence} classification={res.classification} />
            </Panel>
            <Panel title="Calidad y procedencia de los datos">
              <dl className="grid grid-cols-2 gap-x-5 gap-y-2.5 text-[13.5px]">
                <dt className="text-muted">Cobertura</dt>
                <dd className="num">
                  {fmt(res.coverage * 100)} % ({fmt(res.sample_count)} de {fmt(res.expected_samples)}{' '}
                  muestras)
                </dd>
                <dt className="text-muted">Muestras en caché</dt>
                <dd className="num">{fmt(res.stale_fraction * 100)} %</dd>
                <dt className="text-muted">Sesiones de referencia</dt>
                <dd className="num">{res.history_sessions}</dd>
                <dt className="text-muted">Chat</dt>
                <dd>{chat.length ? `${chat.length} intervalos agregados` : 'sin métricas de chat'}</dd>
                <dt className="text-muted">Algoritmo</dt>
                <dd>
                  <Mono>{res.algorithm_version}</Mono>
                </dd>
                <dt className="text-muted">Hash de entrada</dt>
                <dd>
                  <Mono className="text-muted">{res.input_hash}</Mono>
                </dd>
                <dt className="text-muted">Calculado</dt>
                <dd>
                  <LocalTime iso={run.created_at.toISOString()} />
                </dd>
              </dl>
            </Panel>
          </div>

          <Panel
            title="Traza de la sesión"
            aside={<span>Bandas numeradas = hallazgos; líneas discontinuas = eventos registrados</span>}
          >
            <TraceChart
              height={360}
              points={packSeries(
                samples.map((s) => ({ t: s.sampled_at, v: s.viewer_count, stale: s.is_stale })),
              )}
              bands={bands}
              events={events
                .filter((e) => EVENT_LABEL[e.type])
                .map((e) => ({ t: e.occurred_at.toISOString(), label: EVENT_LABEL[e.type]! }))}
              chat={packSeries(
                chat.map((c) => ({ t: c.bucket_start, v: Math.round((c.messages * 60) / c.bucket_seconds) })),
              )}
            />
          </Panel>

          <div className="grid gap-5 lg:grid-cols-[1fr_1.6fr]">
            <Panel title="Factores de la puntuación">
              {res.factors.length ? (
                <ul className="space-y-2.5">
                  {res.factors.map((f) => (
                    <li key={f.detector}>
                      <div className="flex justify-between text-[13.5px]">
                        <span className="font-mono text-[12.5px] text-text-2">{f.detector}</span>
                        <span className="num">
                          {f.validated ? `${nf2.format(f.contribution)} pts` : 'experimental, 0 pts'}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-surface-2">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${Math.min(100, f.contribution)}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[13.5px] text-muted">Ningún detector encontró desviaciones.</p>
              )}
              {res.baseline && (
                <div className="mt-5 border-t border-line pt-3 text-[13px]">
                  <div className="mb-1 font-medium">Línea base del canal</div>
                  <dl className="grid grid-cols-2 gap-1 text-muted">
                    <dt>Media típica</dt>
                    <dd className="num text-text-2">{fmt(res.baseline.avg_viewers_median)}</dd>
                    <dt>Pico típico</dt>
                    <dd className="num text-text-2">{fmt(res.baseline.peak_viewers_median)}</dd>
                    <dt>Duración típica</dt>
                    <dd className="num text-text-2">{duration(res.baseline.duration_minutes_median)}</dd>
                  </dl>
                </div>
              )}
            </Panel>

            <Panel title="Cronología de hallazgos" aside={<LedgerVerify channelId={ch.id} />}>
              {findings.length ? (
                <ol className="space-y-4">
                  {findings.map((f, i) => {
                    const l = ledgerByKey.get(`${f.detector}|${new Date(f.window_start).toISOString()}`);
                    const k = KIND_LABEL[f.kind]!;
                    return (
                      <li
                        key={i}
                        className="border-l-2 pl-3"
                        style={{
                          borderColor:
                            f.severity >= 0.6
                              ? 'var(--sev-significant)'
                              : f.severity >= 0.3
                                ? 'var(--sev-moderate)'
                                : 'var(--sev-mild)',
                        }}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="num text-[13px] font-semibold text-muted">#{i + 1}</span>
                          <span className="font-medium">{f.title}</span>
                          <span
                            title={k.tip}
                            className={cx('rounded-full border px-1.5 text-[11px] leading-[18px]', k.cls)}
                          >
                            {k.label}
                          </span>
                          {!f.validated && (
                            <span className="rounded-full border border-line-strong px-1.5 text-[11px] leading-[18px] text-muted">
                              experimental
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[12.5px] text-muted">
                          <LocalTime iso={f.window_start} mode="time" />–
                          <LocalTime iso={f.window_end} mode="time" />,{' '}
                          <span className="font-mono">{f.detector}</span>, severidad {nf2.format(f.severity)},
                          confianza {nf2.format(f.confidence)}
                        </div>
                        <p className="mt-1.5 max-w-[78ch] text-[14px] text-text-2">{f.explanation}</p>
                        <details className="mt-1.5 text-[13px]">
                          <summary className="cursor-pointer text-muted hover:text-text">
                            Explicaciones legítimas y datos técnicos
                          </summary>
                          <ul className="mt-1.5 list-disc pl-5 text-text-2">
                            {f.alternative_explanations.map((a) => (
                              <li key={a}>{a}</li>
                            ))}
                          </ul>
                          <pre className="mt-2 overflow-x-auto rounded-[6px] border border-line bg-sunk p-2.5 font-mono text-[11.5px] text-text-2">
                            {JSON.stringify(f.evidence, null, 2)}
                          </pre>
                          {l ? (
                            <p className="mt-1.5 text-muted">
                              Registro de evidencias #{l.chain_index}: <Mono>{l.content_hash}</Mono>
                            </p>
                          ) : (
                            <p className="mt-1.5 text-muted">
                              No registrado en el libro de evidencias (análisis provisional o severidad nula).
                            </p>
                          )}
                        </details>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="text-[13.5px] text-muted">
                  Sin hallazgos: los detectores no encontraron desviaciones relevantes en esta sesión.
                </p>
              )}
            </Panel>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Posibles explicaciones legítimas">
              <ul className="list-disc space-y-1 pl-5 text-[13.5px] text-text-2">
                {res.legitimate_explanations.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </Panel>
            <Panel title="Limitaciones de este análisis">
              <ul className="list-disc space-y-1 pl-5 text-[13.5px] text-text-2">
                {res.limitations.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </Panel>
          </div>
          <p className="text-[12.5px] text-muted">
            Clasificación actual: <ClassBadge c={res.classification} />. Consulta la{' '}
            <Link href="/methodology" className="underline">
              metodología
            </Link>{' '}
            para el significado de cada detector.
          </p>
        </>
      )}
    </div>
  );
}
