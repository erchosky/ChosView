'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { cx } from './ui';

// 16px stroke icons (24-unit grid) for faster scanning of the navigation.
const ICONS: Record<string, string> = {
  '/': 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9 16-4-4',
  '/explore': 'M4 6h16M4 12h16M4 18h10',
  '/live': 'M3 12h4l2-5 4 10 2-5h6',
  '/compare': 'M5 20V10m7 10V4m7 16v-7',
  '/forensics': 'M12 3 4 6v6c0 4.4 3.4 8 8 9 4.6-1 8-4.6 8-9V6l-8-3Zm-3 9 2 2 4-4',
  '/history': 'M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5',
  '/alerts': 'M6 16V11a6 6 0 1 1 12 0v5l2 2H4l2-2Zm4 4h4',
  '/reports': 'M7 3h7l5 5v13H7V3Zm7 0v5h5M10 13h6m-6 4h6',
  '/lab': 'M9 3v6L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2L15 9V3M8 3h8M7 15h10',
  '/methodology': 'M4 5a2 2 0 0 1 2-2h5v18H6a2 2 0 0 0-2 2V5Zm16 0a2 2 0 0 0-2-2h-5v18h5a2 2 0 0 1 2 2V5Z',
  '/status': 'M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a14 14 0 0 1 20 0M12 19.5h.01',
  '/settings':
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm7.4 6a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z',
};

function NavIcon({ href }: { href: string }) {
  const d = ICONS[href];
  if (!d) return null;
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={d} />
    </svg>
  );
}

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
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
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
        <Link href="/" className="hidden h-16 min-w-0 items-center gap-2.5 px-5 lg:flex">
          <Mark />
          <span className="min-w-0 leading-none">
            <span className="block text-[16px] font-semibold tracking-[-0.01em]">ChosView</span>
            <span className="block truncate text-[11.5px] text-muted">Audience intelligence</span>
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
                      <span className="flex items-center gap-2.5 pl-1.5">
                        <span className={active(it.href) ? 'text-accent' : 'text-muted'}>
                          <NavIcon href={it.href} />
                        </span>
                        {it.label}
                      </span>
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
