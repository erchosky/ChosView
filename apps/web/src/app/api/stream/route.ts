import { getAlert, isUuid } from '@chosview/database';
import { db } from '@/lib/server/db';
import { HttpError, rateLimit, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

const g = globalThis as unknown as { __chosviewSse?: number };
const MAX_STREAMS = 300;

/**
 * Server-Sent Events: live samples (from the collector's NOTIFY chosview_samples) and new alerts.
 * One shared LISTEN connection per process; the stream only forwards events for requested channels.
 */
export const GET = route(async (req: Request) => {
  await rateLimit(req.headers, 'sse', 30, 60);
  if ((g.__chosviewSse ?? 0) >= MAX_STREAMS) throw new HttpError(503, 'Demasiadas conexiones en tiempo real');
  const u = new URL(req.url);
  const channels = new Set((u.searchParams.get('channels') ?? '').split(',').filter(isUuid).slice(0, 100));
  const wantAlerts = u.searchParams.get('alerts') === '1';
  const sql = db();
  const enc = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      g.__chosviewSse = (g.__chosviewSse ?? 0) + 1;
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          /* closed */
        }
      };
      const subs: { unlisten: () => Promise<void> }[] = [];
      if (channels.size) {
        subs.push(
          await sql.listen('chosview_samples', (payload) => {
            try {
              const m = JSON.parse(payload) as { c: string; v: number; t: string; s: boolean };
              if (channels.has(m.c)) send('sample', m);
            } catch {
              /* ignore malformed */
            }
          }),
        );
      }
      if (wantAlerts) {
        subs.push(
          await sql.listen('chosview_alerts', async (id) => {
            const a = await getAlert(sql, id).catch(() => null);
            if (a) send('alert', a);
          }),
        );
      }
      send('ready', { channels: channels.size, alerts: wantAlerts });
      const ping = setInterval(() => {
        try {
          controller.enqueue(enc.encode(`: ping\n\n`));
        } catch {
          /* closed */
        }
      }, 25_000);
      cleanup = () => {
        clearInterval(ping);
        for (const s of subs) void s.unlisten().catch(() => undefined);
        g.__chosviewSse = Math.max(0, (g.__chosviewSse ?? 1) - 1);
      };
      req.signal.addEventListener('abort', () => {
        cleanup?.();
        cleanup = null;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      cleanup?.();
      cleanup = null;
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
});
