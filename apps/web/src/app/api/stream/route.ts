import { type AlertRow, getAlert, isUuid } from '@chosview/database';
import { db } from '@/lib/server/db';
import { HttpError, rateLimit, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

const g = globalThis as unknown as { __chosviewSse?: number };
const MAX_STREAMS = 300;

/** Every connected client is notified of the same alert at once: they share a single lookup. */
const alertLookups = new Map<string, Promise<AlertRow | null>>();
function sharedAlert(id: string): Promise<AlertRow | null> {
  let hit = alertLookups.get(id);
  if (!hit) {
    hit = getAlert(db(), id).catch(() => null);
    alertLookups.set(id, hit);
    setTimeout(() => alertLookups.delete(id), 5_000).unref();
  }
  return hit;
}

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

  let open = true;
  let cleanup: (() => void) | null = null;
  const close = () => {
    open = false;
    cleanup?.();
    cleanup = null;
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          /* closed */
        }
      };
      // Registered first so a client that leaves during setup is still cleaned up.
      req.signal.addEventListener('abort', () => {
        close();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
      g.__chosviewSse = (g.__chosviewSse ?? 0) + 1;
      const subs: { unlisten: () => Promise<void> }[] = [];
      const timer: { ping?: ReturnType<typeof setInterval> } = {};
      cleanup = () => {
        clearInterval(timer.ping);
        for (const s of subs) void s.unlisten().catch(() => undefined);
        g.__chosviewSse = Math.max(0, (g.__chosviewSse ?? 1) - 1);
      };
      try {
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
              const a = await sharedAlert(id);
              if (a) send('alert', a);
            }),
          );
        }
      } catch {
        close();
        controller.error(new Error('listen failed'));
        return;
      }
      // The client may have gone away while the LISTENs were being set up.
      if (!open || req.signal.aborted) {
        close();
        return;
      }
      send('ready', { channels: channels.size, alerts: wantAlerts });
      timer.ping = setInterval(() => {
        try {
          controller.enqueue(enc.encode(`: ping\n\n`));
        } catch {
          close();
        }
      }, 25_000);
    },
    cancel() {
      close();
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
