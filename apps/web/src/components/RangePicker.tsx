'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { cx } from './ui';

const OPTS = [
  ['24h', '24 h'],
  ['7d', '7 días'],
  ['30d', '30 días'],
  ['90d', '90 días'],
] as const;

export function RangePicker({ current }: { current: string }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [custom, setCustom] = useState(current === 'custom');
  const [from, setFrom] = useState(sp.get('from')?.slice(0, 16) ?? '');
  const [to, setTo] = useState(sp.get('to')?.slice(0, 16) ?? '');
  const go = (params: Record<string, string | null>) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(params)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    router.push(`${path}?${next.toString()}`, { scroll: false });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        role="radiogroup"
        aria-label="Periodo"
        className="inline-flex rounded-[6px] border border-line-strong p-0.5"
      >
        {OPTS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={current === k}
            onClick={() => {
              setCustom(false);
              go({ range: k, from: null, to: null });
            }}
            className={cx(
              'h-7 rounded-[4px] px-2.5 text-[13px]',
              current === k ? 'bg-surface-2 font-medium text-text' : 'text-muted hover:text-text',
            )}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={current === 'custom'}
          onClick={() => setCustom(true)}
          className={cx(
            'h-7 rounded-[4px] px-2.5 text-[13px]',
            current === 'custom' ? 'bg-surface-2 font-medium text-text' : 'text-muted hover:text-text',
          )}
        >
          Personalizado
        </button>
      </div>
      {custom && (
        <form
          className="flex flex-wrap items-center gap-2 text-[13px]"
          onSubmit={(e) => {
            e.preventDefault();
            if (from && to)
              go({ range: 'custom', from: new Date(from).toISOString(), to: new Date(to).toISOString() });
          }}
        >
          <label className="flex items-center gap-1.5 text-muted">
            Desde
            <input
              type="datetime-local"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-8 rounded-[6px] border border-line-strong bg-surface px-2 text-text"
              required
            />
          </label>
          <label className="flex items-center gap-1.5 text-muted">
            Hasta
            <input
              type="datetime-local"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-8 rounded-[6px] border border-line-strong bg-surface px-2 text-text"
              required
            />
          </label>
          <button className="h-8 rounded-[6px] bg-accent px-3 font-medium text-accent-ink">Aplicar</button>
        </form>
      )}
    </div>
  );
}
