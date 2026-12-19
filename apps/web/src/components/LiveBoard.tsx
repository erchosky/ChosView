'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Platform } from '@chosview/shared-types';
import { Sparkline } from './charts';
import { Avatar, PlatformMark, cx } from './ui';

export interface LiveTile {
  channelId: string;
  platform: Platform;
  login: string;
  displayName: string;
  avatarUrl: string | null;
  isLive: boolean;
  viewers: number | null;
  values: number[];
  status: string;
  intervalS: number;
  lastError: string | null;
  chat: boolean;
}

const nf = new Intl.NumberFormat('es-ES');

export function LiveBoard({ tiles: initial }: { tiles: LiveTile[] }) {
  const [tiles, setTiles] = useState(initial);
  const [conn, setConn] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const [last, setLast] = useState<Record<string, { t: number; stale: boolean }>>({});
  const [now, setNow] = useState(0);

  useEffect(() => {
    const ids = initial.map((t) => t.channelId).join(',');
    if (!ids) return;
    const es = new EventSource(`/api/stream?channels=${ids}`);
    es.addEventListener('ready', () => setConn('open'));
    es.addEventListener('sample', (ev) => {
      const m = JSON.parse((ev as MessageEvent).data) as { c: string; v: number; t: string; s: boolean };
      setTiles((ts) =>
        ts.map((t) =>
          t.channelId === m.c
            ? { ...t, isLive: true, viewers: m.v, values: [...t.values.slice(-119), m.v] }
            : t,
        ),
      );
      setLast((l) => ({ ...l, [m.c]: { t: Date.parse(m.t), stale: m.s } }));
      setNow(Date.now());
    });
    es.onerror = () => setConn('closed');
    const iv = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      es.close();
      clearInterval(iv);
    };
  }, [initial]);

  return (
    <div>
      <p className="mb-3 text-[13px] text-muted" role="status">
        {conn === 'open'
          ? 'Conectado: las cifras se actualizan con cada muestra que toma el recopilador.'
          : conn === 'connecting'
            ? 'Conectando con el flujo en tiempo real…'
            : 'Conexión en tiempo real interrumpida; el navegador reintentará automáticamente.'}
      </p>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {tiles.map((t) => {
          const l = last[t.channelId];
          const age = l && now ? Math.max(0, Math.round((now - l.t) / 1000)) : null;
          return (
            <li
              key={t.channelId}
              className={cx(
                'rounded-[10px] border bg-surface p-4',
                t.isLive ? 'border-line-strong' : 'border-line opacity-80',
              )}
            >
              <Link
                href={`/channel/${t.platform}/${encodeURIComponent(t.login)}`}
                className="flex items-center gap-3"
              >
                <Avatar src={t.avatarUrl} name={t.displayName} platform={t.platform} size={36} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{t.displayName}</div>
                  <PlatformMark platform={t.platform} />
                </div>
                <div className="text-right">
                  <div className="num text-[1.4rem] leading-none font-semibold">
                    {t.isLive && t.viewers !== null ? nf.format(t.viewers) : '—'}
                  </div>
                  <div className={cx('text-[12px]', t.isLive ? 'text-danger' : 'text-muted')}>
                    {t.isLive ? 'en directo' : 'offline'}
                  </div>
                </div>
              </Link>
              <div className="mt-3">
                {t.values.length > 1 ? (
                  <Sparkline values={t.values} color={t.platform} height={44} />
                ) : (
                  <div className="flex h-[44px] items-center text-[12.5px] text-muted">
                    Sin muestras recientes
                  </div>
                )}
              </div>
              <div className="mt-2 flex flex-wrap justify-between gap-2 text-[12px] text-muted">
                <span>
                  cada {t.intervalS} s{t.chat ? ', con chat' : ''}
                  {t.status !== 'active' && (
                    <span className="text-warn">, {t.status === 'paused' ? 'en pausa' : 'con errores'}</span>
                  )}
                </span>
                {age !== null && (
                  <span className={l?.stale ? 'text-warn' : ''}>
                    {l?.stale ? 'posible caché, ' : ''}hace {age} s
                  </span>
                )}
              </div>
              {t.lastError && (
                <p className="mt-1 truncate text-[12px] text-danger" title={t.lastError}>
                  {t.lastError}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
