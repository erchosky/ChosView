import 'server-only';
import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { hitCounter } from '@chosview/database';
import { isPlatformError } from '@chosview/platform-adapters';
import { db } from './db';
import { env } from './env';

export function clientIp(h: Headers): string {
  // Forwarded headers are only honoured behind a trusted reverse proxy (CHOSVIEW_TRUST_PROXY=true);
  // otherwise they could be spoofed to evade rate limits.
  if (env.trustProxy) {
    const xff = h.get('x-forwarded-for');
    if (xff) return xff.split(',')[0]!.trim();
    const real = h.get('x-real-ip');
    if (real) return real.trim();
  }
  return 'direct';
}

/** IPs are never stored in clear: salted HMAC, truncated. */
export function ipHash(h: Headers): string {
  return createHmac('sha256', env.hashSalt || 'chosview')
    .update(clientIp(h))
    .digest('hex')
    .slice(0, 20);
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export async function rateLimit(
  h: Headers,
  scope: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const r = await hitCounter(db(), `${scope}:${ipHash(h)}`, windowSeconds, limit);
  if (!r.allowed) {
    const retry = Math.max(1, Math.ceil((r.resetAt.getTime() - Date.now()) / 1000));
    throw new HttpError(429, 'Demasiadas peticiones. Espera un momento e inténtalo de nuevo.', {
      'Retry-After': String(retry),
    });
  }
}

/** CSRF defence for state-changing requests: same-origin check on Origin (or Referer) + JSON body. */
export function assertSameOrigin(req: Request): void {
  const origin =
    req.headers.get('origin') ??
    (req.headers.get('referer') ? new URL(req.headers.get('referer')!).origin : null);
  const host = req.headers.get('host');
  const allowed = new Set([env.publicOrigin]);
  if (host) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  if (!origin || !allowed.has(origin)) throw new HttpError(403, 'Origen no permitido');
}

export async function readJson<T>(req: Request, maxBytes = 32_000): Promise<T> {
  if (!(req.headers.get('content-type') ?? '').includes('application/json'))
    throw new HttpError(415, 'Se esperaba application/json');
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Cuerpo demasiado grande');
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, 'JSON no válido');
  }
}

const PLATFORM_ERRORS: Record<string, [number, string]> = {
  not_configured: [503, 'Las credenciales de esta plataforma no están configuradas en el servidor.'],
  rate_limited: [429, 'La plataforma limita las peticiones en este momento. Reintenta en unos segundos.'],
  unauthorized: [502, 'La plataforma rechazó las credenciales del servidor.'],
  forbidden: [502, 'La plataforma denegó el acceso a este recurso.'],
  not_found: [404, 'No existe en la plataforma.'],
  bad_request: [400, 'La plataforma rechazó la petición.'],
  timeout: [504, 'La plataforma tardó demasiado en responder.'],
  network: [502, 'No se pudo contactar con la plataforma.'],
  upstream: [502, 'La plataforma devolvió un error.'],
  invalid_response: [502, 'Respuesta inesperada de la plataforma.'],
};

/** Uniform JSON errors. Internal messages, stack traces and upstream bodies never reach clients. */
export function errorResponse(e: unknown): NextResponse {
  if (e instanceof HttpError)
    return NextResponse.json({ error: e.message }, { status: e.status, headers: e.headers });
  if (isPlatformError(e)) {
    const [status, message] = PLATFORM_ERRORS[e.code] ?? [502, 'Error de la plataforma'];
    const headers: Record<string, string> = e.retryAfterMs
      ? { 'Retry-After': String(Math.ceil(e.retryAfterMs / 1000)) }
      : {};
    return NextResponse.json({ error: message, code: e.code, platform: e.platform }, { status, headers });
  }
  console.error(
    JSON.stringify({
      level: 'error',
      service: 'web',
      msg: 'unhandled route error',
      error: (e as Error)?.message?.slice(0, 300),
    }),
  );
  return NextResponse.json({ error: 'Error interno' }, { status: 500 });
}

export function route<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      return errorResponse(e);
    }
  };
}
