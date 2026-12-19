'use client';
import { useState } from 'react';
import { btn, cx } from './ui';

export function ReportForm({
  channels,
  preset,
}: {
  channels: { id: string; label: string; sessions: { id: string; label: string }[] }[];
  preset: { channel?: string; session?: string };
}) {
  const [channel, setChannel] = useState(
    preset.channel && channels.some((c) => c.id === preset.channel)
      ? preset.channel
      : (channels[0]?.id ?? ''),
  );
  const [session, setSession] = useState(preset.session ?? '');
  const [days, setDays] = useState('7');
  const sessions = channels.find((c) => c.id === channel)?.sessions ?? [];
  const href = (format: string) => {
    const q = new URLSearchParams({ channel, format });
    if (session) q.set('session', session);
    else {
      const to = new Date();
      q.set('to', to.toISOString());
      q.set('from', new Date(to.getTime() - Number(days) * 86400_000).toISOString());
    }
    return `/api/reports?${q}`;
  };
  const field = 'h-9 rounded-[6px] border border-line-strong bg-surface px-2 text-[14px]';
  if (!channels.length)
    return <p className="text-[13.5px] text-muted">No hay canales con muestras para generar informes.</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-4">
        <label className="flex flex-col gap-1 text-[12.5px] text-muted">
          Canal
          <select
            className={field}
            value={channel}
            onChange={(e) => (setChannel(e.target.value), setSession(''))}
          >
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12.5px] text-muted">
          Retransmisión
          <select className={field} value={session} onChange={(e) => setSession(e.target.value)}>
            <option value="">Periodo completo</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        {!session && (
          <label className="flex flex-col gap-1 text-[12.5px] text-muted">
            Periodo
            <select className={field} value={days} onChange={(e) => setDays(e.target.value)}>
              <option value="1">Últimas 24 horas</option>
              <option value="7">Últimos 7 días</option>
              <option value="30">Últimos 30 días</option>
              <option value="90">Últimos 90 días</option>
            </select>
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <a className={cx(btn.base, btn.primary)} href={href('pdf')}>
          Descargar PDF
        </a>
        <a className={cx(btn.base, btn.ghost)} href={href('html')}>
          HTML
        </a>
        <a className={cx(btn.base, btn.ghost)} href={href('csv')}>
          CSV de muestras
        </a>
        <a className={cx(btn.base, btn.ghost)} href={href('json')}>
          JSON reproducible
        </a>
      </div>
    </div>
  );
}
