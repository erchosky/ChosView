'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ChannelSummary } from '@chosview/shared-types';
import { Avatar, PlatformMark, btn, cx, field } from './ui';

/** Adds channels to the comparison. Resolves search hits to ChosView ids via the profile endpoint. */
export function ComparePicker({ ids }: { ids: string[] }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<ChannelSummary[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        const d = (await r.json()) as { hits: ChannelSummary[] };
        setHits(d.hits?.slice(0, 8) ?? []);
      } catch {
        /* aborted */
      }
    }, 250);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
  }, [q]);
  const add = async (h: ChannelSummary) => {
    setErr(null);
    const r = await fetch(`/api/channels/${h.platform}/${encodeURIComponent(h.login)}`);
    const d = (await r.json()) as { channel?: { id: string }; error?: string };
    if (!d.channel) return setErr(d.error ?? 'No se pudo añadir');
    const next = [...new Set([...ids, d.channel.id])].slice(0, 6);
    setQ('');
    setHits([]);
    const params = new URLSearchParams(sp.toString());
    params.set('c', next.join(','));
    router.push(`/compare?${params}`);
  };
  return (
    <div className="relative max-w-[420px]">
      <label className="mb-1 block text-[12.5px] text-muted" htmlFor="cmp-q">
        Añadir canal (máximo 6)
      </label>
      <input
        id="cmp-q"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Nombre o URL"
        autoComplete="off"
        className={cx(field.base, field.md, 'w-full')}
      />
      {q.trim().length >= 2 && hits.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-[8px] border border-line-strong bg-surface">
          {hits.map((h) => (
            <li key={`${h.platform}:${h.platformChannelId}`}>
              <button
                type="button"
                onClick={() => add(h)}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-2"
              >
                <Avatar src={h.avatarUrl} name={h.displayName} platform={h.platform} size={24} />
                <span className="flex-1 truncate">{h.displayName}</span>
                <PlatformMark platform={h.platform} withName={false} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {err && <p className="mt-1 text-[13px] text-danger">{err}</p>}
      {ids.length > 0 && (
        <button
          type="button"
          className={cx(btn.base, btn.quiet, 'mt-2')}
          onClick={() => router.push('/compare')}
        >
          Vaciar comparación
        </button>
      )}
    </div>
  );
}
