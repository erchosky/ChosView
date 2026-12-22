import type { ReactNode } from 'react';
import Link from 'next/link';
import type { DataKind, Platform } from '@chosview/shared-types';
import { CLASSIFICATION_LABELS, type Classification } from '@chosview/shared-types';

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

export function PageHeader({
  title,
  lead,
  actions,
  meta,
}: {
  title: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[1.65rem] leading-tight font-semibold tracking-[-0.015em] text-text">{title}</h1>
        {lead && <p className="mt-1.5 max-w-[68ch] text-[15px] text-text-2">{lead}</p>}
        {meta && <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Panel({
  title,
  aside,
  children,
  className,
  pad = true,
  id,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  pad?: boolean;
  id?: string;
}) {
  return (
    <section id={id} className={cx('rounded-[10px] border border-line bg-surface', className)}>
      {(title || aside) && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-4 py-2.5">
          {title && <h2 className="text-[14px] font-semibold text-text">{title}</h2>}
          {aside && <div className="flex max-w-full items-center gap-2 text-sm text-muted">{aside}</div>}
        </div>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  );
}

const KIND_STYLE: Record<DataKind, { label: string; cls: string; tip: string }> = {
  official: {
    label: 'oficial',
    cls: 'text-ok border-ok/40',
    tip: 'Dato devuelto tal cual por la API oficial de la plataforma.',
  },
  calculated: {
    label: 'calculado',
    cls: 'text-text-2 border-line-strong',
    tip: 'Calculado por ChosView a partir de muestras oficiales recopiladas.',
  },
  estimated: {
    label: 'estimado',
    cls: 'text-warn border-warn/40',
    tip: 'Aproximación modelada (p. ej. horas de visualización a partir de muestras discretas).',
  },
  simulated: {
    label: 'simulado',
    cls: 'text-danger border-danger/50',
    tip: 'Producido por el adaptador simulado. No corresponde a ningún canal real.',
  },
  unavailable: {
    label: 'no disponible',
    cls: 'text-muted border-line',
    tip: 'La plataforma no lo expone o las credenciales configuradas no lo permiten.',
  },
};

export function Kind({ kind, note }: { kind: DataKind; note?: string }) {
  const k = KIND_STYLE[kind];
  return (
    <span
      title={note ? `${k.tip} ${note}` : k.tip}
      className={cx(
        'inline-flex shrink-0 items-center rounded-full border px-1.5 text-[11px] leading-[18px]',
        k.cls,
      )}
    >
      {k.label}
    </span>
  );
}

export function PlatformMark({
  platform,
  withName = true,
  size = 'sm',
}: {
  platform: Platform;
  withName?: boolean;
  size?: 'sm' | 'md';
}) {
  const dot = platform === 'twitch' ? 'bg-twitch' : 'bg-kick';
  return (
    <span className={cx('inline-flex items-center gap-1.5', size === 'md' ? 'text-sm' : 'text-[13px]')}>
      <span
        aria-hidden
        className={cx('inline-block rounded-[3px]', dot, size === 'md' ? 'size-2.5' : 'size-2')}
      />
      {withName && (
        <span className={platform === 'twitch' ? 'text-twitch-ink' : 'text-kick-ink'}>
          {platform === 'twitch' ? 'Twitch' : 'Kick'}
        </span>
      )}
    </span>
  );
}

export function LiveDot({ live }: { live: boolean | null }) {
  if (live === null) return <span className="text-[13px] text-muted">estado desconocido</span>;
  return live ? (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-danger">
      <span className="relative inline-flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-danger opacity-60 motion-reduce:hidden" />
        <span className="relative inline-flex size-2 rounded-full bg-danger" />
      </span>
      en directo
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
      <span className="inline-flex size-2 rounded-full bg-line-strong" />
      offline
    </span>
  );
}

export function Stat({
  label,
  value,
  kind,
  sub,
  tip,
}: {
  label: ReactNode;
  value: ReactNode;
  kind?: DataKind;
  sub?: ReactNode;
  tip?: string;
}) {
  return (
    <div className="min-w-0" title={tip}>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] text-muted">
        <span>{label}</span>
        {kind && <Kind kind={kind} />}
      </div>
      <div className="num mt-0.5 text-[1.35rem] leading-tight font-semibold tracking-[-0.01em] text-text">
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[12.5px] text-muted">{sub}</div>}
    </div>
  );
}

const CLS_COLOR: Record<Classification, string> = {
  insufficient_data: 'text-muted border-line-strong',
  expected: 'text-ok border-ok/40',
  mild: 'text-[var(--sev-mild)] border-[var(--sev-mild)]/50',
  moderate: 'text-[var(--sev-moderate)] border-[var(--sev-moderate)]/50',
  significant: 'text-[var(--sev-significant)] border-[var(--sev-significant)]/60',
};

export function ClassBadge({ c }: { c: Classification }) {
  return (
    <span
      className={cx(
        'inline-flex items-center whitespace-nowrap rounded-full border px-2 text-[12px] leading-5 font-medium',
        CLS_COLOR[c],
      )}
    >
      {CLASSIFICATION_LABELS[c].es}
    </span>
  );
}

export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-[10px] border border-dashed border-line-strong px-6 py-10 text-center">
      <p className="font-medium text-text">{title}</p>
      {children && <div className="mx-auto mt-1.5 max-w-[58ch] text-sm text-muted">{children}</div>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'warn' | 'danger';
  children: ReactNode;
}) {
  const cls =
    tone === 'danger'
      ? 'border-danger/50 bg-danger/8 text-text'
      : tone === 'warn'
        ? 'border-warn/50 bg-warn/8 text-text'
        : 'border-line-strong bg-surface-2 text-text-2';
  return <div className={cx('rounded-[8px] border px-3.5 py-2.5 text-sm', cls)}>{children}</div>;
}

export const btn = {
  base: 'inline-flex items-center justify-center gap-1.5 rounded-[6px] px-3 h-8 text-[13.5px] font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
  primary: 'bg-accent text-accent-ink hover:brightness-110',
  ghost: 'border border-line-strong text-text hover:bg-surface-2',
  quiet: 'text-text-2 hover:text-text hover:bg-surface-2',
  danger: 'border border-danger/60 text-danger hover:bg-danger/10',
};

/** Shared look for text inputs and selects (sizes: sm = h-8, md = h-9). */
export const field = {
  base: 'rounded-[6px] border border-line-strong bg-surface text-text placeholder:text-muted transition-colors hover:border-muted focus-visible:border-accent',
  sm: 'h-8 px-2 text-[13.5px]',
  md: 'h-9 px-3 text-[14px]',
};

export function ButtonLink({
  href,
  children,
  variant = 'ghost',
}: {
  href: string;
  children: ReactNode;
  variant?: 'primary' | 'ghost' | 'quiet';
}) {
  return (
    <Link href={href} className={cx(btn.base, btn[variant])}>
      {children}
    </Link>
  );
}

export function Avatar({
  src,
  name,
  platform,
  size = 40,
}: {
  src: string | null;
  name: string;
  platform: Platform;
  size?: number;
}) {
  const ring = platform === 'twitch' ? 'ring-twitch/70' : 'ring-kick/70';
  if (src)
    return (
      // Avatars come from the platforms' CDNs; next/image optimisation is disabled (no external loader).
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className={cx('shrink-0 rounded-[8px] object-cover ring-2', ring)}
        style={{ width: size, height: size }}
        referrerPolicy="no-referrer"
      />
    );
  return (
    <span
      aria-hidden
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-[8px] bg-surface-2 font-semibold text-text-2 ring-2',
        ring,
      )}
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton', className)} aria-hidden />;
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('font-mono text-[12.5px] break-all', className)}>{children}</span>;
}

export function channelHref(platform: Platform, login: string) {
  return `/channel/${platform}/${encodeURIComponent(login)}`;
}
