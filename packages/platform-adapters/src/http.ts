import type { Platform } from '@chosview/shared-types';
import type { RateBudget, RequestPriority } from './budget.ts';
import type { z } from 'zod';
import { PlatformError } from './errors.ts';

export interface RequestObserver {
  (event: { sourceId: string; ok: boolean; latencyMs: number; status: number | null; error?: string }): void;
}

export interface HttpResult<T> {
  data: T;
  status: number;
  headers: Headers;
  latencyMs: number;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Strip anything token-like before it reaches logs or error messages. */
export function redact(text: string): string {
  return text
    .replace(/(bearer|oauth)[:\s]+[A-Za-z0-9._~+/-]+=*/gi, '$1 [redacted]')
    .replace(/(client_secret|access_token|refresh_token|token)=([^&\s"]+)/gi, '$1=[redacted]')
    .slice(0, 300);
}

export function statusToCode(status: number): PlatformError['code'] {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  if (status >= 400 && status < 500) return 'bad_request';
  return 'upstream';
}

export interface JsonRequest<S extends z.ZodType> {
  platform: Platform;
  sourceId: string;
  url: string;
  init?: RequestInit;
  schema: S;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  observer?: RequestObserver;
}

/**
 * Fetch + timeout + JSON + schema validation. Never follows redirects (prevents being bounced to
 * unexpected hosts) and only ever targets URLs built by the adapters from fixed base URLs.
 */
export async function requestJson<S extends z.ZodType>(req: JsonRequest<S>): Promise<HttpResult<z.infer<S>>> {
  const started = performance.now();
  const f = req.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await f(req.url, {
      ...req.init,
      redirect: 'manual',
      signal: AbortSignal.timeout(req.timeoutMs ?? 10_000),
    });
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const isTimeout = (err as Error).name === 'TimeoutError' || (err as Error).name === 'AbortError';
    const msg = isTimeout ? 'Request timed out' : 'Network error contacting platform';
    req.observer?.({ sourceId: req.sourceId, ok: false, latencyMs, status: null, error: msg });
    throw new PlatformError(req.platform, isTimeout ? 'timeout' : 'network', msg);
  }
  const latencyMs = Math.round(performance.now() - started);
  if (!res.ok) {
    const retryAfter = res.headers.get('retry-after');
    const reset = res.headers.get('ratelimit-reset');
    let retryAfterMs: number | null = null;
    if (retryAfter && /^\d+$/.test(retryAfter)) retryAfterMs = Number(retryAfter) * 1000;
    else if (reset && /^\d+$/.test(reset)) retryAfterMs = Math.max(0, Number(reset) * 1000 - Date.now());
    let detail = '';
    try {
      const body = (await res.json()) as { message?: unknown };
      if (typeof body?.message === 'string') detail = `: ${redact(body.message)}`;
    } catch {
      /* non-JSON error body: ignore */
    }
    const code = res.status >= 300 && res.status < 400 ? 'upstream' : statusToCode(res.status);
    const msg = `${req.platform} API responded ${res.status}${detail}`;
    req.observer?.({ sourceId: req.sourceId, ok: false, latencyMs, status: res.status, error: msg });
    throw new PlatformError(req.platform, code, msg, { status: res.status, retryAfterMs });
  }
  let json: unknown;
  try {
    json = res.status === 204 ? {} : await res.json();
  } catch {
    req.observer?.({
      sourceId: req.sourceId,
      ok: false,
      latencyMs,
      status: res.status,
      error: 'invalid JSON',
    });
    throw new PlatformError(req.platform, 'invalid_response', 'Platform returned invalid JSON', {
      status: res.status,
    });
  }
  const parsed = req.schema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const msg = `Unexpected response shape from ${req.sourceId} (${issue?.path.join('.') ?? '?'}: ${issue?.message ?? ''})`;
    req.observer?.({ sourceId: req.sourceId, ok: false, latencyMs, status: res.status, error: msg });
    throw new PlatformError(req.platform, 'invalid_response', msg, { status: res.status });
  }
  req.observer?.({ sourceId: req.sourceId, ok: true, latencyMs, status: res.status });
  return { data: parsed.data, status: res.status, headers: res.headers, latencyMs };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function pickCacheHeaders(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ['age', 'cache-control', 'date', 'x-cache', 'cf-cache-status', 'etag', 'last-modified']) {
    const v = h.get(k);
    if (v) out[k] = v.slice(0, 120);
  }
  return out;
}

export interface AuthorizedCall<T> {
  platform: Platform;
  budget: RateBudget;
  priority: RequestPriority;
  maxWaitMs: number;
  /** Returns the bearer token to use (throws not_configured when unavailable). */
  bearer: () => Promise<string>;
  /** Called once after a 401; return false to give up instead of retrying. */
  onUnauthorized: () => Promise<boolean>;
  send: (bearer: string) => Promise<HttpResult<T>>;
}

/**
 * Shared request policy for authenticated platform calls: spend budget, send, feed 429s back to the
 * shared budget, and retry exactly once after refreshing credentials on 401.
 */
export async function authorizedCall<T>(c: AuthorizedCall<T>): Promise<HttpResult<T>> {
  for (let attempt = 0; ; attempt++) {
    await c.budget.acquire(c.platform, 1, c.priority, c.maxWaitMs);
    try {
      return await c.send(await c.bearer());
    } catch (e) {
      if (e instanceof PlatformError && e.code === 'rate_limited') {
        await c.budget.report(c.platform, {
          remaining: 0,
          resetAt: new Date(Date.now() + (e.retryAfterMs ?? 60_000)),
          limited: true,
        });
        throw e;
      }
      if (
        e instanceof PlatformError &&
        e.code === 'unauthorized' &&
        attempt === 0 &&
        (await c.onUnauthorized())
      )
        continue;
      throw e;
    }
  }
}
