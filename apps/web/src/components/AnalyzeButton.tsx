'use client';
import { useState } from 'react';
import { api } from '@/lib/client/local';
import { btn, cx } from './ui';

export function AnalyzeButton({ sessionId, label = 'Reanalizar' }: { sessionId: string; label?: string }) {
  const [state, setState] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className={cx(btn.base, btn.ghost)}
        onClick={async () => {
          setState('…');
          try {
            const r = await api<{ queued: boolean }>(`/api/analysis/${sessionId}`, {
              method: 'POST',
              json: {},
            });
            setState(r.queued ? 'En cola: recarga en unos segundos.' : 'Ya había un análisis en cola.');
          } catch (e) {
            setState((e as Error).message);
          }
        }}
      >
        {label}
      </button>
      {state && (
        <span role="status" className="text-[12.5px] text-muted">
          {state}
        </span>
      )}
    </span>
  );
}
