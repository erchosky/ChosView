import { createHash } from 'node:crypto';

/** Deterministic JSON: object keys sorted recursively, no whitespace. Used for hashes and report reproducibility. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = sortDeep(v);
    }
    return out;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  return value;
}

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

export const GENESIS_HASH = '0'.repeat(64);

/** content_hash = SHA-256(prev_hash || "\n" || canonical_json(record)) */
export function chainHash(prevHash: string, record: Record<string, unknown>): string {
  return sha256Hex(`${prevHash}\n${canonicalJson(record)}`);
}
