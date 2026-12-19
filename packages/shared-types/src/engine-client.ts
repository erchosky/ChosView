import type { AnalyzeRequest, AnalyzeResponse } from './forensics.ts';

export interface EngineHealth {
  ok: boolean;
  latencyMs: number;
  algorithm_version?: string;
  engine_version?: string;
}

export interface AlgorithmMeta {
  algorithm_version: string;
  engine_version: string;
  detectors: { id: string; weight: number; validated: boolean; doc: string }[];
  parameters: Record<string, unknown>;
}

/** HTTP client for the forensic engine, shared by the web app and the collector. */
export class ForensicEngineClient {
  constructor(
    readonly baseUrl: string,
    private readonly token = '',
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  async health(): Promise<EngineHealth> {
    const t = performance.now();
    try {
      const r = await this.fetchImpl(`${this.baseUrl}/health`, {
        signal: AbortSignal.timeout(3000),
        cache: 'no-store',
      });
      const latencyMs = Math.round(performance.now() - t);
      return r.ok
        ? { ok: true, latencyMs, ...((await r.json()) as Omit<EngineHealth, 'ok' | 'latencyMs'>) }
        : { ok: false, latencyMs };
    } catch {
      return { ok: false, latencyMs: Math.round(performance.now() - t) };
    }
  }

  async algorithm(): Promise<AlgorithmMeta> {
    const r = await this.fetchImpl(`${this.baseUrl}/v1/algorithm`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });
    if (!r.ok) throw new Error(`forensic engine /v1/algorithm responded ${r.status}`);
    return (await r.json()) as AlgorithmMeta;
  }

  async analyze(req: AnalyzeRequest): Promise<AnalyzeResponse> {
    const r = await this.fetchImpl(`${this.baseUrl}/v1/analyze`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(req),
      signal: AbortSignal.timeout(120_000),
      cache: 'no-store',
    });
    if (!r.ok) throw new Error(`forensic engine responded ${r.status}`);
    return (await r.json()) as AnalyzeResponse;
  }
}
