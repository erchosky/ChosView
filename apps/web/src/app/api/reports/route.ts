import { recordReport } from '@chosview/database';
import { db } from '@/lib/server/db';
import { buildReport, toCsv, toHtml, toPdf } from '@/lib/server/report';
import { HttpError, rateLimit, route } from '@/lib/server/security';
import { canonicalJson, sha256Hex } from '@chosview/database';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const TYPES = {
  pdf: 'application/pdf',
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
  html: 'text/html; charset=utf-8',
} as const;

export const GET = route(async (req: Request) => {
  await rateLimit(req.headers, 'report', 30, 600);
  const u = new URL(req.url);
  const format = (u.searchParams.get('format') ?? 'json') as keyof typeof TYPES;
  if (!(format in TYPES)) throw new HttpError(400, 'Formato no soportado');
  const channelId = u.searchParams.get('channel') ?? '';
  const sessionId = u.searchParams.get('session') || null;
  const to = u.searchParams.get('to') ? new Date(u.searchParams.get('to')!) : new Date();
  const from = u.searchParams.get('from')
    ? new Date(u.searchParams.get('from')!)
    : new Date(to.getTime() - 7 * 86400_000);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to)
    throw new HttpError(400, 'Rango no válido');
  const data = await buildReport({ channelId, sessionId, from, to });
  if (!data) throw new HttpError(404, 'Canal o sesión no encontrados');
  const body: Buffer | string =
    format === 'pdf'
      ? await toPdf(data)
      : format === 'csv'
        ? toCsv(data)
        : format === 'html'
          ? toHtml(data)
          : JSON.stringify(data, null, 2);
  const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  const contentHash = sha256Hex(bytes);
  await recordReport(db(), {
    channelId: data.channel.id,
    sessionId: data.session?.id ?? null,
    format,
    from: new Date(data.period.from),
    to: new Date(data.period.to),
    algorithmVersion: data.analysis?.algorithm_version ?? null,
    runId: data.analysis?.run_id ?? null,
    inputHash: data.analysis?.input_hash ?? sha256Hex(canonicalJson(data.samples)),
    contentHash,
    byteSize: bytes.length,
  });
  const name = `chosview_${data.channel.platform_id}_${data.channel.login}_${data.period.from.slice(0, 10)}.${format}`;
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': TYPES[format],
      'Content-Disposition': `attachment; filename="${name.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      'X-ChosView-Content-SHA256': contentHash,
      'Cache-Control': 'no-store',
      ...(format === 'html'
        ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:" }
        : {}),
    },
  });
});
