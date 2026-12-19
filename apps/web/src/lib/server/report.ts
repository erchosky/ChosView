import 'server-only';
import PDFDocument from 'pdfkit';
import type { AnalyzeRequest, AnalyzeResponse } from '@chosview/shared-types';
import { CLASSIFICATION_LABELS, PLATFORM_META } from '@chosview/shared-types';
import {
  type AnalysisRunRow,
  type AnomalyRow,
  type ChannelRow,
  type SessionRow,
  buildAnalyzeRequest,
  canonicalJson,
  chatMetricsRange,
  eventsRange,
  getChannelById,
  getSession,
  latestRunForSession,
  latestRuns,
  anomaliesForRun,
  listDataSources,
  rangeStats,
  sha256Hex,
  verifyLedger,
} from '@chosview/database';
import { db } from './db';

export const REPORT_VERSION = 'chosview-report/1';

export interface ReportData {
  report_version: string;
  generated_at: string;
  channel: Pick<
    ChannelRow,
    | 'id'
    | 'platform_id'
    | 'platform_channel_id'
    | 'login'
    | 'display_name'
    | 'description'
    | 'language'
    | 'broadcaster_type'
    | 'followers_count'
    | 'followers_source'
  > & { url: string; platform_created_at: string | null };
  period: { from: string; to: string };
  session:
    | (Pick<
        SessionRow,
        | 'id'
        | 'platform_stream_key'
        | 'title'
        | 'category_name'
        | 'sample_count'
        | 'peak_viewers'
        | 'avg_viewers'
        | 'status'
      > & { started_at: string; ended_at: string | null })
    | null;
  stats: Record<string, number | string | null>;
  samples: { t: string; viewers: number; stale: boolean; source: string }[];
  chat: { t: string; bucket_seconds: number; messages: number; unique_chatters: number; repeated: number }[];
  events: { t: string; type: string; source: string; payload: Record<string, unknown> }[];
  analysis: {
    run_id: string;
    algorithm_version: string;
    created_at: string;
    provisional: boolean;
    input_hash: string;
    result: AnalyzeResponse;
  } | null;
  anomalies: Pick<
    AnomalyRow,
    | 'id'
    | 'detector'
    | 'evidence_kind'
    | 'severity'
    | 'confidence'
    | 'title'
    | 'explanation'
    | 'alternative_explanations'
    | 'chain_index'
    | 'content_hash'
    | 'prev_hash'
  >[] &
    { window_start?: string }[];
  ledger: { valid: boolean; entries: number; head_hash: string | null; reason: string | null };
  sources: { id: string; name: string; kind: string; endpoint: string | null; limitations: string | null }[];
  methodology: string[];
  limitations: string[];
  conclusions: string[];
  reproducibility: { engine_request: AnalyzeRequest | null; samples_hash: string; instructions: string };
}

const METHODOLOGY = [
  'Las muestras proceden de las APIs oficiales indicadas en "Fuentes" y se recopilan a intervalos regulares; ChosView no estima espectadores individuales.',
  'El motor forense aplica detectores explicables: z-score modificado (mediana/MAD) sobre cambios logarítmicos, índice de ruido de rotación de audiencia, segmentación por cambios de régimen con CUSUM, autocorrelación, comparación con el histórico del propio canal (z robusto e IQR) y relación entre chat y audiencia.',
  'La Audience Anomaly Score (0–100) combina solo detectores validados con datos sintéticos etiquetados: 100·(1−Π(1−peso·severidad·confianza)). Mide desviación estadística; no es una probabilidad de uso de bots ni un porcentaje de espectadores falsos.',
  'Cada hallazgo se guarda en un registro de evidencias encadenado con SHA-256; cualquier modificación posterior rompe la cadena.',
];

function conclusions(run: AnalysisRunRow | null, anomalies: number): string[] {
  if (!run)
    return [
      'No existe un análisis forense para este periodo. Las estadísticas descriptivas se calculan a partir de las muestras recopiladas.',
    ];
  const r = run.result;
  const cls = CLASSIFICATION_LABELS[r.classification].es;
  const base = `Clasificación: ${cls}. Puntuación ${r.score === null ? 'no calculada' : r.score.toFixed(1)} sobre 100, confianza ${(r.confidence * 100).toFixed(0)} %, cobertura ${(r.coverage * 100).toFixed(0)} % con ${r.sample_count} muestras y ${r.history_sessions} sesiones de referencia.`;
  if (r.classification === 'insufficient_data')
    return [base, 'No hay datos suficientes para extraer conclusiones sobre esta retransmisión.'];
  if (r.classification === 'expected')
    return [
      base,
      'Las muestras recopiladas no muestran desviaciones estadísticas relevantes respecto a los modelos y al histórico disponible.',
    ];
  return [
    base,
    `Se registraron ${anomalies} hallazgos en el registro de evidencias. Indican un comportamiento estadísticamente inusual de la serie de espectadores, no una prueba de audiencia artificial.`,
    'Antes de extraer conclusiones conviene contrastar las explicaciones legítimas listadas en cada hallazgo (raids, eventos, destacados en portada, caché de la plataforma).',
  ];
}

export async function buildReport(opts: {
  channelId: string;
  sessionId: string | null;
  from: Date;
  to: Date;
}): Promise<ReportData | null> {
  const sql = db();
  const channel = await getChannelById(sql, opts.channelId);
  if (!channel) return null;
  let session: SessionRow | null = null;
  let from = opts.from;
  let to = opts.to;
  if (opts.sessionId) {
    session = await getSession(sql, opts.sessionId);
    if (!session || session.channel_id !== channel.id) return null;
    from = session.started_at;
    to = session.ended_at ?? session.last_sample_at ?? new Date();
  }
  const [stats, samplesRows, chat, events, sources, ledger] = await Promise.all([
    rangeStats(sql, channel.id, from, to),
    sql<{ sampled_at: Date; viewer_count: number; is_stale: boolean; source_id: string }[]>`
      SELECT sampled_at, viewer_count, is_stale, source_id FROM audience_samples WHERE channel_id = ${channel.id} AND sampled_at BETWEEN ${from} AND ${to} ORDER BY sampled_at LIMIT 200000`,
    chatMetricsRange(sql, channel.id, from, to),
    eventsRange(sql, channel.id, from, to, 2000),
    listDataSources(sql),
    verifyLedger(sql, channel.id),
  ]);
  const run = session
    ? await latestRunForSession(sql, session.id)
    : ((await latestRuns(sql, channel.id, 1))[0] ?? null);
  const anomalies = run ? await anomaliesForRun(sql, run.id) : [];
  const usedSources = new Set([
    ...samplesRows.map((s) => s.source_id),
    ...chat.map((c) => c.source_id),
    ...events.map((e) => e.source_id),
  ]);
  const built = session ? await buildAnalyzeRequest(sql, session.id) : null;
  const samples = samplesRows.map((s) => ({
    t: s.sampled_at.toISOString(),
    viewers: s.viewer_count,
    stale: s.is_stale,
    source: s.source_id,
  }));
  return {
    report_version: REPORT_VERSION,
    generated_at: new Date().toISOString(),
    channel: {
      id: channel.id,
      platform_id: channel.platform_id,
      platform_channel_id: channel.platform_channel_id,
      login: channel.login,
      display_name: channel.display_name,
      description: channel.description,
      language: channel.language,
      broadcaster_type: channel.broadcaster_type,
      followers_count: channel.followers_count,
      followers_source: channel.followers_source,
      url: PLATFORM_META[channel.platform_id].channelUrl(channel.login),
      platform_created_at: channel.platform_created_at?.toISOString() ?? null,
    },
    period: { from: from.toISOString(), to: to.toISOString() },
    session: session
      ? {
          id: session.id,
          platform_stream_key: session.platform_stream_key,
          title: session.title,
          category_name: session.category_name,
          sample_count: session.sample_count,
          peak_viewers: session.peak_viewers,
          avg_viewers: session.avg_viewers,
          status: session.status,
          started_at: session.started_at.toISOString(),
          ended_at: session.ended_at?.toISOString() ?? null,
        }
      : null,
    stats: {
      samples: stats.samples,
      sessions: stats.sessions,
      peak: stats.peak,
      avg: stats.avg,
      median: stats.median,
      stddev: stats.stddev,
      cv: stats.cv,
      p10: stats.p10,
      p90: stats.p90,
      hours_streamed: stats.hours_streamed,
      watch_hours_estimated: stats.watch_hours_estimated,
      stale_samples: stats.stale_samples,
    },
    samples,
    chat: chat.map((c) => ({
      t: c.bucket_start.toISOString(),
      bucket_seconds: c.bucket_seconds,
      messages: c.messages,
      unique_chatters: c.unique_chatters,
      repeated: c.repeated_messages,
    })),
    events: events
      .map((e) => ({ t: e.occurred_at.toISOString(), type: e.type, source: e.source_id, payload: e.payload }))
      .reverse(),
    analysis: run
      ? {
          run_id: run.id,
          algorithm_version: run.algorithm_version,
          created_at: run.created_at.toISOString(),
          provisional: run.provisional,
          input_hash: run.input_hash,
          result: run.result,
        }
      : null,
    anomalies: anomalies.map((a) => ({
      id: a.id,
      detector: a.detector,
      evidence_kind: a.evidence_kind,
      severity: a.severity,
      confidence: a.confidence,
      title: a.title,
      explanation: a.explanation,
      alternative_explanations: a.alternative_explanations,
      chain_index: a.chain_index,
      content_hash: a.content_hash,
      prev_hash: a.prev_hash,
      window_start: a.window_start.toISOString(),
    })),
    ledger: {
      valid: ledger.valid,
      entries: ledger.entries,
      head_hash: ledger.headHash,
      reason: ledger.reason,
    },
    sources: sources
      .filter((s) => usedSources.has(s.id))
      .map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.kind,
        endpoint: s.endpoint,
        limitations: s.limitations,
      })),
    methodology: METHODOLOGY,
    limitations: [
      ...(run?.result.limitations ?? [
        'El histórico comienza cuando ChosView empezó a recopilar este canal.',
      ]),
      'Twitch y Kick no definen ni actualizan el contador de espectadores de la misma forma; las comparaciones entre plataformas son orientativas.',
    ],
    conclusions: conclusions(run, anomalies.length),
    reproducibility: {
      engine_request: built?.req ?? null,
      samples_hash: sha256Hex(canonicalJson(samples)),
      instructions:
        'Envía reproducibility.engine_request a POST /v1/analyze del motor con la misma algorithm_version: el input_hash y el resultado deben coincidir con analysis.',
    },
  } as ReportData;
}

// ------------------------------------------------------------------ renderers

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(r: ReportData): string {
  const lines = [
    `# ChosView ${r.report_version}; canal ${r.channel.platform_id}:${r.channel.login}; periodo ${r.period.from}/${r.period.to}; muestras calculadas a partir de fuentes oficiales`,
    'sampled_at_utc,viewer_count,possibly_cached,source_id',
    ...r.samples.map((s) => [s.t, s.viewers, s.stale, s.source].map(csvCell).join(',')),
  ];
  return lines.join('\n') + '\n';
}

function esc(s: unknown): string {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

function svgTrace(samples: ReportData['samples'], w = 860, h = 220): string {
  if (samples.length < 2) return '<p>Sin muestras suficientes para la gráfica.</p>';
  const t0 = Date.parse(samples[0]!.t);
  const t1 = Date.parse(samples[samples.length - 1]!.t);
  const max = Math.max(...samples.map((s) => s.viewers), 1);
  const step = Math.max(1, Math.floor(samples.length / 1500));
  const pts = samples
    .filter((_, i) => i % step === 0)
    .map(
      (s) =>
        `${(((Date.parse(s.t) - t0) / Math.max(1, t1 - t0)) * (w - 50) + 45).toFixed(1)},${(h - 20 - (s.viewers / max) * (h - 40)).toFixed(1)}`,
    );
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Evolución de espectadores"><rect width="${w}" height="${h}" fill="#fff"/><line x1="45" y1="${h - 20}" x2="${w - 5}" y2="${h - 20}" stroke="#c2c9da"/><text x="4" y="24" font-size="11" fill="#5f6a85">${max.toLocaleString('es-ES')}</text><text x="4" y="${h - 22}" font-size="11" fill="#5f6a85">0</text><polyline fill="none" stroke="#b7791f" stroke-width="1.5" points="${pts.join(' ')}"/></svg>`;
}

export function toHtml(r: ReportData): string {
  const res = r.analysis?.result;
  const stat = (k: string, v: unknown) => `<tr><th>${esc(k)}</th><td>${esc(v ?? '—')}</td></tr>`;
  const f = (n: unknown, d = 0) =>
    typeof n === 'number' && Number.isFinite(n)
      ? n.toLocaleString('es-ES', { maximumFractionDigits: d })
      : '—';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>Informe ChosView · ${esc(r.channel.display_name)}</title>
<style>body{font:15px/1.55 system-ui,sans-serif;color:#121a2e;max-width:920px;margin:32px auto;padding:0 20px}h1{font-size:26px;margin:0}h2{font-size:18px;margin:28px 0 8px;border-bottom:1px solid #d9deea;padding-bottom:4px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid #e8ecf4;vertical-align:top}th{color:#5f6a85;font-weight:500;width:38%}code{font:12px ui-monospace,monospace;word-break:break-all}.muted{color:#5f6a85}.f{border:1px solid #d9deea;border-radius:8px;padding:10px 12px;margin:8px 0}</style></head><body>
<h1>${esc(r.channel.display_name)} <span class="muted">(${esc(r.channel.platform_id)}:${esc(r.channel.login)})</span></h1>
<p class="muted">Informe técnico ChosView ${esc(r.report_version)} generado ${esc(r.generated_at)} (UTC). Periodo ${esc(r.period.from)} – ${esc(r.period.to)}.</p>
<h2>Resumen del canal</h2><table>${stat('URL', r.channel.url)}${stat('Identificador público', r.channel.platform_channel_id)}${stat('Idioma', r.channel.language)}${stat('Tipo de emisor', r.channel.broadcaster_type)}${stat('Seguidores', r.channel.followers_count === null ? 'no disponible con las credenciales configuradas' : `${f(r.channel.followers_count)} (${r.channel.followers_source})`)}${r.session ? stat('Sesión', `${r.session.title ?? ''} — ${r.session.category_name ?? ''}`) : ''}</table>
<h2>Estadísticas (calculadas a partir de muestras oficiales)</h2><table>${stat('Muestras', f(r.stats.samples))}${stat('Sesiones en el periodo', f(r.stats.sessions))}${stat('Pico observado', f(r.stats.peak))}${stat('Media', f(r.stats.avg))}${stat('Mediana', f(r.stats.median))}${stat('Desviación estándar', f(r.stats.stddev, 1))}${stat('Coeficiente de variación', f(r.stats.cv, 3))}${stat('Horas retransmitidas', f(r.stats.hours_streamed, 1))}${stat('Horas de visualización (estimadas)', f(r.stats.watch_hours_estimated))}${stat('Muestras posiblemente en caché', f(r.stats.stale_samples))}</table>
<h2>Gráfica</h2>${svgTrace(r.samples)}
<h2>Análisis forense</h2>${res ? `<table>${stat('Clasificación', CLASSIFICATION_LABELS[res.classification].es)}${stat('Audience Anomaly Score', res.score === null ? 'no calculada' : res.score.toFixed(1))}${stat('Confianza', `${(res.confidence * 100).toFixed(0)} %`)}${stat('Cobertura', `${(res.coverage * 100).toFixed(0)} % (${res.sample_count}/${res.expected_samples} muestras)`)}${stat('Sesiones de referencia', res.history_sessions)}${stat('Versión del algoritmo', r.analysis!.algorithm_version)}${stat('Hash de entrada', r.analysis!.input_hash)}</table>` : '<p>No hay análisis para este periodo.</p>'}
<h2>Cronología de anomalías</h2>${r.anomalies.length ? r.anomalies.map((a, i) => `<div class="f"><strong>#${i + 1} ${esc(a.title)}</strong> <span class="muted">(${esc(a.evidence_kind)}, ${esc(a.detector)}, severidad ${f(a.severity, 2)}, confianza ${f(a.confidence, 2)})</span><p>${esc(a.explanation)}</p><p class="muted">Explicaciones legítimas posibles: ${esc((a.alternative_explanations as string[]).join('; '))}</p><p class="muted">Registro ${esc(a.chain_index)} · <code>${esc(a.content_hash)}</code></p></div>`).join('') : '<p>Sin hallazgos registrados.</p>'}
<p class="muted">Integridad del registro de evidencias: ${r.ledger.valid ? `cadena válida (${r.ledger.entries} entradas, cabeza <code>${esc(r.ledger.head_hash)}</code>)` : `CADENA ROTA: ${esc(r.ledger.reason)}`}.</p>
<h2>Eventos</h2><table>${
    r.events
      .slice(0, 200)
      .map(
        (e) => `<tr><td>${esc(e.t)}</td><td>${esc(e.type)}</td><td class="muted">${esc(e.source)}</td></tr>`,
      )
      .join('') || '<tr><td>Sin eventos.</td></tr>'
  }</table>
<h2>Metodología</h2>${r.methodology.map((m) => `<p>${esc(m)}</p>`).join('')}
<h2>Fuentes utilizadas</h2><table>${r.sources.map((s) => `<tr><th>${esc(s.name)}</th><td><code>${esc(s.endpoint)}</code><br><span class="muted">${esc(s.limitations)}</span></td></tr>`).join('')}</table>
<h2>Limitaciones</h2><ul>${r.limitations.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
<h2>Conclusiones</h2>${r.conclusions.map((c) => `<p>${esc(c)}</p>`).join('')}
<h2>Reproducibilidad</h2><p class="muted">${esc(r.reproducibility.instructions)} Hash de muestras: <code>${esc(r.reproducibility.samples_hash)}</code>. La exportación JSON incluye la petición exacta al motor.</p>
</body></html>`;
}

export async function toPdf(r: ReportData): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    info: {
      Title: `Informe ChosView ${r.channel.login}`,
      Author: 'ChosView',
      Subject: 'Audience analysis report',
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const res = r.analysis?.result;
  const f = (n: unknown, d = 0) =>
    typeof n === 'number' && Number.isFinite(n)
      ? n.toLocaleString('es-ES', { maximumFractionDigits: d })
      : '—';
  const h2 = (t: string) =>
    doc
      .moveDown(0.8)
      .font('Helvetica-Bold')
      .fontSize(13)
      .fillColor('#121a2e')
      .text(t)
      .moveDown(0.3)
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#36415c');
  const row = (k: string, v: string) =>
    doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);

  doc.font('Helvetica-Bold').fontSize(20).fillColor('#121a2e').text(`${r.channel.display_name}`);
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#5f6a85')
    .text(`${r.channel.platform_id}:${r.channel.login} — ${r.channel.url}`);
  doc.text(
    `Informe ${r.report_version}, generado ${r.generated_at} UTC. Periodo ${r.period.from} – ${r.period.to}.`,
  );

  h2('Estadísticas (calculadas a partir de muestras oficiales)');
  row('Muestras', f(r.stats.samples));
  row('Sesiones', f(r.stats.sessions));
  row('Pico observado', f(r.stats.peak));
  row('Media / mediana', `${f(r.stats.avg)} / ${f(r.stats.median)}`);
  row('Desviación estándar', f(r.stats.stddev, 1));
  row('Horas retransmitidas', f(r.stats.hours_streamed, 1));
  row('Horas de visualización (estimadas)', f(r.stats.watch_hours_estimated));
  row('Seguidores', r.channel.followers_count === null ? 'no disponible' : f(r.channel.followers_count));

  // Vector trace.
  if (r.samples.length > 1) {
    h2('Evolución de espectadores');
    const x0 = 60,
      y0 = doc.y + 6,
      w = 470,
      hh = 150;
    const t0 = Date.parse(r.samples[0]!.t),
      t1 = Date.parse(r.samples[r.samples.length - 1]!.t);
    const max = Math.max(...r.samples.map((s) => s.viewers), 1);
    doc
      .save()
      .strokeColor('#c2c9da')
      .lineWidth(0.5)
      .moveTo(x0, y0 + hh)
      .lineTo(x0 + w, y0 + hh)
      .stroke();
    doc
      .fontSize(8)
      .fillColor('#5f6a85')
      .text(f(max), 10, y0 - 3, { width: 45, align: 'right' })
      .text('0', 10, y0 + hh - 6, { width: 45, align: 'right' });
    const step = Math.max(1, Math.floor(r.samples.length / 1200));
    doc.strokeColor('#b7791f').lineWidth(1);
    r.samples.forEach((s, i) => {
      if (i % step) return;
      const x = x0 + ((Date.parse(s.t) - t0) / Math.max(1, t1 - t0)) * w;
      const y = y0 + hh - (s.viewers / max) * hh;
      if (i === 0) doc.moveTo(x, y);
      else doc.lineTo(x, y);
    });
    doc.stroke().restore();
    doc.x = 48;
    doc.y = y0 + hh + 14;
    doc.fontSize(10);
  }

  h2('Análisis forense');
  if (res) {
    row('Clasificación', CLASSIFICATION_LABELS[res.classification].es);
    row('Audience Anomaly Score', res.score === null ? 'no calculada' : `${res.score.toFixed(1)} / 100`);
    row(
      'Confianza / cobertura',
      `${(res.confidence * 100).toFixed(0)} % / ${(res.coverage * 100).toFixed(0)} %`,
    );
    row('Muestras analizadas', `${res.sample_count} de ${res.expected_samples}`);
    row('Versión del algoritmo', r.analysis!.algorithm_version);
    row('Hash de entrada', r.analysis!.input_hash);
  } else doc.text('No hay análisis para este periodo.');

  h2('Cronología de anomalías');
  if (!r.anomalies.length) doc.text('Sin hallazgos registrados.');
  r.anomalies.forEach((a, i) => {
    doc
      .font('Helvetica-Bold')
      .text(`#${i + 1} ${a.title}`)
      .font('Helvetica')
      .fillColor('#5f6a85')
      .text(
        `${a.evidence_kind}, ${a.detector}, severidad ${f(a.severity, 2)}, confianza ${f(a.confidence, 2)}`,
      )
      .fillColor('#36415c')
      .text(a.explanation);
    doc
      .fillColor('#5f6a85')
      .text(`Explicaciones legítimas: ${(a.alternative_explanations as string[]).join('; ')}`)
      .text(`Registro ${a.chain_index}: ${a.content_hash}`)
      .fillColor('#36415c')
      .moveDown(0.4);
  });
  doc.text(
    `Integridad del registro: ${r.ledger.valid ? `válida (${r.ledger.entries} entradas)` : `rota (${r.ledger.reason})`}.`,
  );

  h2('Metodología');
  r.methodology.forEach((m) => doc.text(m).moveDown(0.2));
  h2('Fuentes');
  r.sources.forEach((s) => doc.text(`${s.name} — ${s.endpoint ?? ''}`).moveDown(0.1));
  h2('Limitaciones');
  r.limitations.forEach((l) => doc.text(`• ${l}`));
  h2('Conclusiones');
  r.conclusions.forEach((c) => doc.text(c).moveDown(0.2));
  h2('Reproducibilidad');
  doc.text(r.reproducibility.instructions).text(`Hash de muestras: ${r.reproducibility.samples_hash}`);
  doc.end();
  return done;
}
