import { describe, expect, it } from 'vitest';
import { Scheduler } from '../../services/collector/src/scheduler.ts';

describe('Scheduler', () => {
  it('waits for a run in progress before stop() resolves', async () => {
    const s = new Scheduler();
    let finished = false;
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    s.every('slow', 60_000, async () => {
      started();
      await new Promise((r) => setTimeout(r, 50));
      finished = true;
    });
    await running;
    await s.stop();
    expect(finished).toBe(true);
    expect(s.state.slow!.runs).toBe(1);
  });

  it('records errors without stopping and never schedules after stop()', async () => {
    const s = new Scheduler();
    let calls = 0;
    let failed!: () => void;
    const done = new Promise<void>((r) => (failed = r));
    s.every('boom', 5, () => {
      calls++;
      if (calls === 1) setTimeout(failed, 0);
      throw new Error('kaput');
    });
    await done;
    await s.stop();
    const after = calls;
    await new Promise((r) => setTimeout(r, 30));
    expect(s.state.boom!.lastError).toBe('kaput');
    expect(calls).toBe(after);
  });

  it('stop() gives up after the timeout', async () => {
    const s = new Scheduler();
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    s.every('hung', 60_000, () => {
      started();
      return new Promise(() => undefined);
    });
    await running;
    const t0 = Date.now();
    await s.stop(40);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});
