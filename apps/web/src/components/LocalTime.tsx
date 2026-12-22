'use client';
import { useSyncExternalStore } from 'react';

const noop = () => () => undefined;

function format(iso: string, mode: 'datetime' | 'date' | 'time' | 'short', relative: boolean): string {
  const d = new Date(iso);
  if (relative) {
    const diff = (d.getTime() - Date.now()) / 1000;
    const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
    const abs = Math.abs(diff);
    return abs < 60
      ? rtf.format(Math.round(diff), 'second')
      : abs < 3600
        ? rtf.format(Math.round(diff / 60), 'minute')
        : abs < 86400
          ? rtf.format(Math.round(diff / 3600), 'hour')
          : rtf.format(Math.round(diff / 86400), 'day');
  }
  const opts: Intl.DateTimeFormatOptions =
    mode === 'date'
      ? { dateStyle: 'medium' }
      : mode === 'time'
        ? { timeStyle: 'short' }
        : mode === 'short'
          ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
          : { dateStyle: 'medium', timeStyle: 'short' };
  return new Intl.DateTimeFormat('es-ES', opts).format(d);
}

/** Renders a UTC instant in the visitor's time zone; the server renders UTC to avoid hydration mismatches. */
export function LocalTime({
  iso,
  mode = 'datetime',
  relative = false,
}: {
  iso: string | null | undefined;
  mode?: 'datetime' | 'date' | 'time' | 'short';
  relative?: boolean;
}) {
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  if (!iso) return <span className="text-muted">—</span>;
  return (
    <time dateTime={iso} title={`${iso} (UTC)`} suppressHydrationWarning>
      {hydrated ? format(iso, mode, relative) : iso.replace('T', ' ').slice(0, 16) + ' UTC'}
    </time>
  );
}
