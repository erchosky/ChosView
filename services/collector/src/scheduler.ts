import { log } from './log.ts';

export interface LoopState {
  lastRun: string | null;
  lastError: string | null;
  runs: number;
  avgMs: number | null;
}

/**
 * Fixed-delay loops (the next run is scheduled after the previous one finishes, so a slow run never
 * overlaps itself). Each loop's last run, error and mean duration are exposed for health checks.
 */
export class Scheduler {
  readonly state: Record<string, LoopState> = {};
  private stopping = false;

  every(name: string, ms: number, fn: () => Promise<unknown>, initialDelay = 0): void {
    const st: LoopState = { lastRun: null, lastError: null, runs: 0, avgMs: null };
    this.state[name] = st;
    const run = async () => {
      if (this.stopping) return;
      const started = performance.now();
      try {
        await fn();
        st.lastError = null;
      } catch (e) {
        st.lastError = (e as Error).message;
        log.error(`${name} failed`, { error: (e as Error).message });
      } finally {
        const took = performance.now() - started;
        st.runs++;
        st.avgMs = st.avgMs === null ? took : st.avgMs * 0.9 + took * 0.1;
        st.lastRun = new Date().toISOString();
        if (!this.stopping) setTimeout(run, ms).unref();
      }
    };
    setTimeout(run, initialDelay).unref();
  }

  stop(): void {
    this.stopping = true;
  }
}
