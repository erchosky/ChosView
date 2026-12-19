import { describe, expect, it } from 'vitest';
import { GENESIS_HASH, canonicalJson, chainHash } from '@chosview/database';
import { staleVerdict } from '../../services/collector/src/poller.ts';

describe('canonical JSON and hash chain', () => {
  it('is independent of key order', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: null } })).toBe(
      canonicalJson({ a: { c: null, d: [1, 2] }, b: 1 }),
    );
    expect(canonicalJson({ a: undefined, b: Number.NaN })).toBe('{"b":null}');
  });
  it('links each entry to the previous one', () => {
    const h1 = chainHash(GENESIS_HASH, { x: 1 });
    const h2 = chainHash(h1, { x: 2 });
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(chainHash(GENESIS_HASH, { x: 1 })).toBe(h1);
    expect(chainHash(chainHash(GENESIS_HASH, { x: 9 }), { x: 2 })).not.toBe(h2);
  });
});

describe('stale sample detection', () => {
  it('flags long runs of identical values', () => {
    expect(staleVerdict([500, 500, 500], 500, {}, 60)).toEqual({ stale: true, reason: 'identical_repeat:4' });
    expect(staleVerdict([500, 501, 500], 500, {}, 60).stale).toBe(false);
  });
  it('ignores tiny audiences where repeats are normal', () => {
    expect(staleVerdict([3, 3, 3], 3, {}, 60).stale).toBe(false);
  });
  it('flags responses older than the sampling interval (Age header)', () => {
    expect(staleVerdict([], 900, { age: '120' }, 60)).toEqual({ stale: true, reason: 'cache_age:120s' });
  });
});
