'use client';
import Link from 'next/link';
import { memo, useEffect, useRef, useState } from 'react';
import type { Platform } from '@chosview/shared-types';
import { Sparkline } from './Sparkline';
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

interface Sample {
  c: string;
  v: number;
  t: string;
  s: boolean;
}

const nf = new Intl.NumberFormat('es-ES');
const nfSigned = new Intl.NumberFormat('es-ES', { signDisplay: 'exceptZero' });

export function LiveBoard({ tiles: initial }: { tiles: LiveTile[] }) {
  const [tiles, setTiles] = useState(initial);
  const [conn, setConn] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const [last, setLast] = useState<Record<string, { t: number; stale: boolean }>>({});
  const [now, setNow] = useState(0);
  const queue = useRef<Sample[]>([]);
  const frame = useRef(0);

  useEffect(() => {
    const ids = initial.map((t) => t.channelId).join(',');
    if (!ids) return;
    const es = new EventSource(`/api/stream?channels=${ids}`);

    // Samples are queued and applied once per animation frame: many channels sampling at the same
    // time produce one render instead of one per message.
    const flush = () => {
      frame.current = 0;
      const batch = queue.current;
      queue.current = [];
      if (!batch.length) return;
      const byChannel = new Map<string, Sample[]>();
      for (const m of batch) byChannel.set(m.c, [...(byChannel.get(m.c) ?? []), m]);
      setTiles((ts) =>
        ts.map((t) => {
          const ms = byChannel.get(t.channelId);
          if (!ms) return t;
          const vs = ms.map((m) => m.v);
          return {
            ...t,
            isLive: true,
            viewers: vs[vs.length - 1]!,
            values: [...t.values, ...vs].slice(-120),
          };
        }),
      );
      setLast((l) => {
        const next = { ...l };
        for (const [c, ms] of byChannel) {
          const m = ms[ms.length - 1]!;
          next[c] = { t: Date.parse(m.t), stale: m.s };
        }
        return next;
      });
      setNow(Date.now());
    };

    es.addEventListener('ready', () => setConn('open'));
    es.addEventListener('sample', (ev) => {
      queue.current.push(JSON.parse((ev as MessageEvent).data) as Sample);
      if (!frame.current) frame.current = requestAnimationFrame(flush);
    });
    es.onopen = () => setConn('open');
    es.onerror = () => setConn(es.readyState === EventSource.CLOSED ? 'closed' : 'connecting');
    const iv = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      es.close();
      clearInterval(iv);
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [initial]);

  const liveCount = tiles.filter((t) => t.isLive).length;

  return (
    <div>
      <p className="mb-3 flex items-center gap-2 text-[13px] text-muted" role="status">
        <span
          aria-hidden
          className={cx(
            'inline-block size-2 rounded-full',
            conn === 'open' ? 'bg-ok' : conn === 'connecting' ? 'animate-pulse bg-warn' : 'bg-danger',
          )}
        />
        {conn === 'open'
          ? `Conectado · ${liveCount} de ${tiles.length} en directo. Las cifras se actualizan con cada muestra.`
          : conn === 'connecting'
            ? 'Conectando con el flujo en tiempo real…'
            : 'Conexión en tiempo real interrumpida. Recarga la página para reconectar.'}
      </p>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {tiles.map((t) => {
          const l = last[t.channelId];
          const age = l && now ? Math.max(0, Math.round((now - l.t) / 1000)) : null;
          return <TileCard key={t.channelId} t={t} age={age} stale={Boolean(l?.stale)} />;
        })}
      </ul>
    </div>
  );
}

const TileCard = memo(function TileCard({
  t,
  age,
  stale,
}: {
  t: LiveTile;
  age: number | null;
  stale: boolean;
}) {
  const n = t.values.length;
  // Change against roughly one minute earlier (or the oldest sample we have), as a quick trend cue.
  const back = Math.max(1, Math.round(60 / Math.max(1, t.intervalS)));
  const delta = t.isLive && n > back ? t.values[n - 1]! - t.values[n - 1 - back]! : null;
  return (
    <li
      className={cx(
        'group rounded-[10px] border bg-surface p-4 transition-colors',
        t.isLive ? 'border-line-strong hover:border-accent/60' : 'border-line opacity-75 hover:opacity-100',
      )}
    >
      <Link
        href={`/channel/${t.platform}/${encodeURIComponent(t.login)}`}
        className="flex items-center gap-3 rounded-[6px]"
      >
        <Avatar src={t.avatarUrl} name={t.displayName} platform={t.platform} size={36} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium group-hover:text-text">{t.displayName}</div>
          <PlatformMark platform={t.platform} />
        </div>
        <div className="text-right">
          <div
            key={t.viewers ?? 'none'}
            className="num text-[1.4rem] leading-none font-semibold motion-safe:animate-[tick_0.6s_ease-out]"
          >
            {t.isLive && t.viewers !== null ? nf.format(t.viewers) : '—'}
          </div>
          <div className="mt-0.5 text-[12px]">
            {t.isLive ? (
              delta !== null && delta !== 0 ? (
                <span className={delta > 0 ? 'text-ok' : 'text-danger'} title="Cambio en el último minuto">
                  {nfSigned.format(delta)} /min
                </span>
              ) : (
                <span className="text-danger">en directo</span>
              )
            ) : (
              <span className="text-muted">offline</span>
            )}
          </div>
        </div>
      </Link>
      <div className="mt-3 h-[44px]">
        {n > 1 ? (
          <Sparkline
            values={t.values}
            color={t.platform}
            height={44}
            label={`Últimas ${n} muestras de espectadores de ${t.displayName}`}
          />
        ) : (
          <div className="flex h-full items-center text-[12.5px] text-muted">Sin muestras recientes</div>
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
          <span className={stale ? 'text-warn' : ''}>
            {stale ? 'posible caché, ' : ''}hace {age} s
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
});
