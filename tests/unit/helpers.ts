import type { FetchLike } from '@chosview/platform-adapters';

export interface Call {
  url: string;
  init: RequestInit | undefined;
}

type Handler = (url: URL, init: RequestInit | undefined, n: number) => Response | Promise<Response>;

/** Deterministic fake of the platform HTTP APIs ("simulated responses" — tests only). */
export function fakeFetch(routes: [RegExp, Handler][]): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const counts = new Map<RegExp, number>();
  const fetch: FetchLike = async (input, init) => {
    calls.push({ url: input, init });
    const url = new URL(input);
    for (const [re, h] of routes) {
      if (re.test(url.origin + url.pathname)) {
        const n = (counts.get(re) ?? 0) + 1;
        counts.set(re, n);
        return h(url, init, n);
      }
    }
    return json({ message: 'no route' }, 404);
  };
  return { fetch, calls };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

export const noBudget = {
  async acquire() {},
  reports: [] as unknown[],
  async report(_p: string, info: unknown) {
    this.reports.push(info);
  },
};
