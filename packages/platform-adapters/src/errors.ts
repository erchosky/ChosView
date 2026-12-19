export type PlatformErrorCode =
  | 'not_configured'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'bad_request'
  | 'upstream'
  | 'timeout'
  | 'network'
  | 'invalid_response';

/** Errors safe to surface to clients: messages never contain tokens, secrets or raw upstream bodies. */
export class PlatformError extends Error {
  readonly code: PlatformErrorCode;
  readonly platform: string;
  readonly status: number | null;
  readonly retryAfterMs: number | null;
  constructor(
    platform: string,
    code: PlatformErrorCode,
    message: string,
    opts: { status?: number | null; retryAfterMs?: number | null } = {},
  ) {
    super(message);
    this.name = 'PlatformError';
    this.platform = platform;
    this.code = code;
    this.status = opts.status ?? null;
    this.retryAfterMs = opts.retryAfterMs ?? null;
  }
  get retryable(): boolean {
    return (
      this.code === 'rate_limited' ||
      this.code === 'upstream' ||
      this.code === 'timeout' ||
      this.code === 'network'
    );
  }
}

export function isPlatformError(e: unknown): e is PlatformError {
  return e instanceof PlatformError;
}
