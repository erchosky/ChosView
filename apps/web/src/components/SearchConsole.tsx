'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ChannelSummary, Platform } from '@chosview/shared-types';
import { type SavedChannel, local } from '@/lib/client/local';
import { compact } from '@/lib/format';
import { Avatar, PlatformMark, cx } from './ui';

type Filter = Platform | 'all';
interface SearchResponse {
  hits: ChannelSummary[];
  errors: { platform: Platform; code: string }[];
  parsed: { platform: Platform | null; login: string; fromUrl: boolean } | null;
}

const ERR: Record<string, string> = {
  not_configured: 'sin credenciales configuradas',
  rate_limited: 'límite de peticiones alcanzado',
  timeout: 'sin respuesta a tiempo',
  network: 'no se pudo contactar',
};

export function SearchConsole({
  variant = 'hero',
  autoFocus = false,
}: {
  variant?: 'hero' | 'compact';
  autoFocus?: boolean;
}) {
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [data, setData] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [saved, setSaved] = useState<{ fav: SavedChannel[]; hist: SavedChannel[] }>({ fav: [], hist: [] });

  useEffect(() => {
    const sync = () => setSaved({ fav: local.favorites(), hist: local.history() });
    sync();
    return local.subscribe(sync);
  }, []);

  // ⌘K / Ctrl+K anywhere, or "/" when not typing in a field, focuses the search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '');
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      setFailure(null);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}&platform=${filter}`, {
          signal: ctrl.signal,
        });
        const body = (await res.json()) as SearchResponse & { error?: string };
        if (!res.ok) throw new Error(body.error ?? 'Error de búsqueda');
        setData(body);
        setActive(body.hits.length ? 0 : -1);
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setFailure((e as Error).message);
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 260);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
  }, [q, filter]);

  const items: (ChannelSummary | SavedChannel)[] =
    q.trim().length >= 2
      ? (data?.hits ?? [])
      : [
          ...saved.fav,
          ...saved.hist.filter(
            (h) => !saved.fav.some((f) => f.platform === h.platform && f.login === h.login),
          ),
        ].slice(0, 10);

  const go = useCallback(
    (c: { platform: Platform; login: string; displayName: string; avatarUrl: string | null }) => {
      local.pushHistory({
        platform: c.platform,
        login: c.login,
        displayName: c.displayName,
        avatarUrl: c.avatarUrl,
      });
      setOpen(false);
      router.push(`/channel/${c.platform}/${encodeURIComponent(c.login)}`);
    },
    [router],
  );

  const submit = () => {
    const sel = items[active];
    if (sel) return go(sel);
    if (data?.parsed?.platform)
      return go({
        platform: data.parsed.platform,
        login: data.parsed.login,
        displayName: data.parsed.login,
        avatarUrl: null,
      });
  };

  const hero = variant === 'hero';
  return (
    <div className={cx('relative w-full', hero ? 'max-w-[760px]' : 'max-w-[440px]')}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className={cx(
          'flex items-stretch rounded-[10px] border bg-surface transition-colors',
          open ? 'border-accent' : 'border-line-strong',
          hero ? 'h-14' : 'h-9',
        )}
      >
        <label htmlFor={`${listId}-q`} className="sr-only">
          Buscar streamer por nombre o URL de Twitch o Kick
        </label>
        <input
          ref={inputRef}
          id={`${listId}-q`}
          role="combobox"
          aria-expanded={open && items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(items.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Escape') {
              if (open) setOpen(false);
              else inputRef.current?.blur();
            }
          }}
          placeholder={
            hero ? 'Nombre del canal, nombre visible o URL de twitch.tv o kick.com' : 'Buscar canal (⌘K)'
          }
          className={cx(
            'min-w-0 flex-1 bg-transparent px-4 text-text outline-none placeholder:text-muted',
            hero ? 'text-[17px]' : 'text-[14px]',
          )}
        />
        {loading && (
          <span
            aria-hidden
            className="mr-2 size-4 shrink-0 animate-spin self-center rounded-full border-2 border-line-strong border-t-accent"
          />
        )}
        {q && !loading && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQ('');
              setData(null);
              inputRef.current?.focus();
            }}
            aria-label="Borrar búsqueda"
            className="mr-1 self-center rounded-[6px] px-1.5 text-[18px] leading-none text-muted hover:text-text"
          >
            ×
          </button>
        )}
        <div
          className={cx('flex items-center gap-0.5 border-l border-line px-1.5', !hero && 'hidden sm:flex')}
          role="radiogroup"
          aria-label="Plataforma"
        >
          {(['all', 'twitch', 'kick'] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={filter === p}
              onClick={() => setFilter(p)}
              className={cx(
                'rounded-[6px] px-2.5 text-[13px] transition-colors',
                hero ? 'h-9' : 'h-7',
                filter === p ? 'bg-surface-2 font-medium text-text' : 'text-muted hover:text-text',
              )}
            >
              {p === 'all' ? 'Ambas' : p === 'twitch' ? 'Twitch' : 'Kick'}
            </button>
          ))}
        </div>
      </form>

      {open && (items.length > 0 || (q.trim().length >= 2 && (loading || failure || data))) && (
        <div className="absolute top-[calc(100%+6px)] right-0 left-0 z-40 overflow-hidden rounded-[10px] border border-line-strong bg-surface shadow-[0_18px_40px_-18px_rgba(0,0,0,0.6)]">
          {q.trim().length < 2 && items.length > 0 && (
            <div className="px-4 pt-2.5 pb-1 text-[12px] text-muted">
              Favoritos y búsquedas recientes (guardados solo en este navegador)
            </div>
          )}
          <ul id={listId} role="listbox" className="max-h-[420px] overflow-y-auto py-1">
            {items.map((c, i) => {
              const hit = 'origin' in c ? c : null;
              return (
                <li
                  key={`${c.platform}:${c.login}`}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    go(c);
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={cx(
                    'flex cursor-pointer items-center gap-3 px-4 py-2',
                    i === active && 'bg-surface-2',
                  )}
                >
                  <Avatar src={c.avatarUrl} name={c.displayName} platform={c.platform} size={34} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium text-text">{c.displayName}</span>
                      {c.displayName.toLowerCase() !== c.login.toLowerCase() && (
                        <span className="truncate text-[13px] text-muted">{c.login}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[12.5px] text-muted">
                      <PlatformMark platform={c.platform} />
                      {hit?.categoryName && <span className="truncate">{hit.categoryName}</span>}
                      {hit?.origin === 'local' && (
                        <span title="Canal ya conocido por ChosView; datos de su última actualización">
                          índice local
                        </span>
                      )}
                      {hit?.origin === 'simulated' && <span className="text-danger">simulado</span>}
                    </div>
                  </div>
                  {hit &&
                    (hit.isLive ? (
                      <span className="num shrink-0 text-[13px] font-medium text-danger">
                        ● {compact(hit.viewerCount)}
                      </span>
                    ) : hit.isLive === false ? (
                      <span className="shrink-0 text-[12.5px] text-muted">offline</span>
                    ) : null)}
                </li>
              );
            })}
          </ul>
          {loading && (
            <div className="border-t border-line px-4 py-2 text-[13px] text-muted">
              Consultando APIs oficiales…
            </div>
          )}
          {failure && q.trim().length >= 2 && (
            <div className="border-t border-line px-4 py-2 text-[13px] text-danger">{failure}</div>
          )}
          {data && !loading && q.trim().length >= 2 && (
            <div className="space-y-1 border-t border-line px-4 py-2 text-[12.5px] text-muted">
              {data.hits.length === 0 && (
                <p className="text-text-2">
                  No hay ningún canal con ese nombre en las plataformas consultadas.
                </p>
              )}
              {data.errors.map((e) => (
                <p key={e.platform}>
                  <PlatformMark platform={e.platform} />: {ERR[e.code] ?? 'error'}
                </p>
              ))}
              {filter !== 'twitch' && (
                <p>Kick no ofrece búsqueda aproximada: se comprueba el nombre exacto del canal.</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
