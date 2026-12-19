'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { cx } from './ui';

const GROUPS: { name: string; items: { href: string; label: string; match?: string }[] }[] = [
  {
    name: 'Investigar',
    items: [
      { href: '/', label: 'Buscar' },
      { href: '/explore', label: 'Explorador' },
      { href: '/live', label: 'En directo' },
      { href: '/compare', label: 'Comparador' },
    ],
  },
  {
    name: 'Evidencias',
    items: [
      { href: '/forensics', label: 'Análisis forense' },
      { href: '/history', label: 'Histórico' },
      { href: '/alerts', label: 'Alertas' },
      { href: '/reports', label: 'Informes' },
    ],
  },
  {
    name: 'Sistema',
    items: [
      { href: '/lab', label: 'Research Lab' },
      { href: '/methodology', label: 'Metodología' },
      { href: '/status', label: 'Fuentes y APIs' },
      { href: '/settings', label: 'Configuración' },
    ],
  },
];

function Mark() {
  // The ChosView mark: a trace that breaks into a spike, inside an evidence bracket.
  return (
    <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
      <path
        d="M4 7V4h3M25 4h3v3M28 25v3h-3M7 28H4v-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        className="text-muted"
      />
      <path
        d="M5 19h5l2-3 2 3 3-11 3 15 2-6h5"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Sidebar() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const active = (href: string) =>
    href === '/' ? path === '/' : path === href || path.startsWith(href + '/');
  return (
    <>
      <div className="flex h-14 items-center justify-between border-b border-line bg-surface px-4 lg:hidden">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <Mark /> ChosView
        </Link>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="nav"
          className="rounded-[6px] border border-line-strong px-3 py-1 text-sm"
        >
          {open ? 'Cerrar' : 'Menú'}
        </button>
      </div>
      <nav
        id="nav"
        aria-label="Principal"
        className={cx(
          'shrink-0 border-r border-line bg-surface lg:sticky lg:top-0 lg:block lg:h-dvh lg:w-[232px] lg:overflow-y-auto',
          open ? 'block' : 'hidden',
        )}
      >
        <Link href="/" className="hidden h-16 items-center gap-2.5 px-5 lg:flex">
          <Mark />
          <span className="leading-none">
            <span className="block text-[16px] font-semibold tracking-[-0.01em]">ChosView</span>
            <span className="block text-[11.5px] text-muted">Streaming audience intelligence</span>
          </span>
        </Link>
        <div className="px-3 pb-6">
          {GROUPS.map((g) => (
            <div key={g.name} className="mt-4">
              <div className="px-2 pb-1 text-[12px] font-medium text-muted">{g.name}</div>
              <ul>
                {g.items.map((it) => (
                  <li key={it.href}>
                    <Link
                      href={it.href}
                      onClick={() => setOpen(false)}
                      aria-current={active(it.href) ? 'page' : undefined}
                      className={cx(
                        'relative flex items-center rounded-[6px] px-2 py-1.5 text-[14px] transition-colors',
                        active(it.href)
                          ? 'bg-accent-soft font-medium text-text'
                          : 'text-text-2 hover:bg-surface-2 hover:text-text',
                      )}
                    >
                      {active(it.href) && (
                        <span
                          aria-hidden
                          className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full bg-accent"
                        />
                      )}
                      <span className="pl-1.5">{it.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </nav>
    </>
  );
}
