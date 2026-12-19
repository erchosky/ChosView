'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client/local';
import { LocalTime } from './LocalTime';
import { btn, cx } from './ui';

export interface AlertItem {
  id: string;
  type: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  body: string;
  created_at: string;
  acknowledged_at: string | null;
  channel_id: string | null;
  ref: Record<string, unknown>;
}

const TYPE: Record<string, string> = {
  'stream.online': 'Inicio',
  'stream.offline': 'Fin',
  'anomaly.significant': 'Anomalía',
  'source.degraded': 'Fuente',
};

export function AlertsFeed({ initial, csrf }: { initial: AlertItem[]; csrf: string | null }) {
  const [items, setItems] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const es = new EventSource('/api/stream?alerts=1');
    es.addEventListener('alert', (ev) => {
      const a = JSON.parse((ev as MessageEvent).data) as AlertItem;
      setItems((xs) => (xs.some((x) => x.id === a.id) ? xs : [a, ...xs]));
    });
    return () => es.close();
  }, []);
  const ack = async (id: string) => {
    try {
      await api(`/api/alerts/${id}`, { method: 'POST', json: {}, csrf: csrf ?? undefined });
      setItems((xs) =>
        xs.map((x) => (x.id === id ? { ...x, acknowledged_at: new Date().toISOString() } : x)),
      );
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (!items.length)
    return (
      <p className="p-4 text-[13.5px] text-muted">
        No hay alertas. Se generan para los canales en seguimiento permanente: inicio y fin de retransmisión y
        anomalías significativas.
      </p>
    );
  return (
    <>
      {err && <p className="px-4 pt-3 text-[13px] text-danger">{err}</p>}
      <ul className="divide-y divide-line">
        {items.map((a) => (
          <li
            key={a.id}
            className={cx('flex flex-wrap items-start gap-3 px-4 py-3', a.acknowledged_at && 'opacity-60')}
          >
            <span
              className={cx(
                'mt-0.5 rounded-full border px-2 text-[11.5px] leading-5',
                a.type === 'anomaly.significant'
                  ? 'border-danger/60 text-danger'
                  : 'border-line-strong text-muted',
              )}
            >
              {TYPE[a.type] ?? a.type}
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-medium">{a.title}</div>
              <p className="text-[13.5px] text-text-2">{a.body}</p>
              <div className="mt-0.5 flex gap-3 text-[12.5px] text-muted">
                <LocalTime iso={a.created_at} />
                {a.channel_id && (
                  <Link
                    className="hover:text-text"
                    href={
                      a.type === 'anomaly.significant'
                        ? `/forensics/${a.channel_id}?session=${String(a.ref.session_id ?? '')}`
                        : `/history/${a.channel_id}`
                    }
                  >
                    Ver detalle
                  </Link>
                )}
              </div>
            </div>
            {csrf && !a.acknowledged_at && (
              <button type="button" className={cx(btn.base, btn.quiet)} onClick={() => ack(a.id)}>
                Marcar como revisada
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
