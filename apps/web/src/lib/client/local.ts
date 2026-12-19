'use client';
import type { Platform } from '@chosview/shared-types';

/** Local-only (browser) search history and favourites. Never sent to the server. */
export interface SavedChannel {
  platform: Platform;
  login: string;
  displayName: string;
  avatarUrl: string | null;
  at: number;
}

const HISTORY = 'chosview.history';
const FAVORITES = 'chosview.favorites';
const EVT = 'chosview:local';

function read(key: string): SavedChannel[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as SavedChannel[];
    return Array.isArray(v)
      ? v.filter(
          (x) => x && (x.platform === 'twitch' || x.platform === 'kick') && typeof x.login === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

function write(key: string, v: SavedChannel[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
    window.dispatchEvent(new Event(EVT));
  } catch {
    /* storage unavailable */
  }
}

export const local = {
  history: () => read(HISTORY),
  favorites: () => read(FAVORITES),
  pushHistory(c: Omit<SavedChannel, 'at'>) {
    const h = read(HISTORY).filter((x) => !(x.platform === c.platform && x.login === c.login));
    write(HISTORY, [{ ...c, at: Date.now() }, ...h].slice(0, 12));
  },
  clearHistory: () => write(HISTORY, []),
  isFavorite: (p: Platform, login: string) =>
    read(FAVORITES).some((x) => x.platform === p && x.login === login),
  toggleFavorite(c: Omit<SavedChannel, 'at'>): boolean {
    const f = read(FAVORITES);
    const exists = f.some((x) => x.platform === c.platform && x.login === c.login);
    write(
      FAVORITES,
      exists
        ? f.filter((x) => !(x.platform === c.platform && x.login === c.login))
        : [{ ...c, at: Date.now() }, ...f].slice(0, 50),
    );
    return !exists;
  },
  subscribe(fn: () => void) {
    window.addEventListener(EVT, fn);
    window.addEventListener('storage', fn);
    return () => {
      window.removeEventListener(EVT, fn);
      window.removeEventListener('storage', fn);
    };
  },
};

export async function api<T>(
  url: string,
  init: RequestInit & { json?: unknown; csrf?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  if (init.csrf) headers['x-chosview-csrf'] = init.csrf;
  const res = await fetch(url, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string>) },
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Error ${res.status}`);
  return data;
}
