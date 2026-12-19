'use client';
import { useState } from 'react';
import { api } from '@/lib/client/local';
import { btn, cx } from './ui';

interface Verification {
  entries: number;
  valid: boolean;
  firstBrokenIndex: string | null;
  reason: string | null;
  headHash: string | null;
}

export function LedgerVerify({ channelId }: { channelId: string }) {
  const [res, setRes] = useState<Verification | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={busy}
        className={cx(btn.base, btn.ghost)}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          try {
            setRes(await api<Verification>(`/api/ledger/${channelId}`));
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Verificando…' : 'Verificar integridad'}
      </button>
      {res && (
        <span role="status" className={cx('text-[13px]', res.valid ? 'text-ok' : 'text-danger')}>
          {res.valid
            ? `Cadena íntegra: ${res.entries} entradas recalculadas con SHA-256.`
            : `Cadena rota en la entrada ${res.firstBrokenIndex}: ${res.reason}.`}
          {res.headHash && (
            <span className="ml-1 font-mono text-[11.5px] text-muted">{res.headHash.slice(0, 16)}…</span>
          )}
        </span>
      )}
      {err && <span className="text-[13px] text-danger">{err}</span>}
    </div>
  );
}
