import { describe, expect, it } from 'vitest';
import { duration } from '../../apps/web/src/lib/format.ts';

describe('duration', () => {
  it('carries rounded minutes into the hour', () => {
    expect(duration(179.6)).toBe('3 h 00 min');
    expect(duration(59.7)).toBe('1 h 00 min');
    expect(duration(125.2)).toBe('2 h 05 min');
    expect(duration(42.4)).toBe('42 min');
    expect(duration(null)).toBe('—');
  });
});
