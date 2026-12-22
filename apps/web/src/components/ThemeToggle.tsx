'use client';
import { useSyncExternalStore } from 'react';

function subscribe(cb: () => void) {
  window.addEventListener('chosview:theme', cb);
  return () => window.removeEventListener('chosview:theme', cb);
}
const snapshot = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, snapshot, () => null);
  const toggle = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('chosview.theme', next);
    } catch {
      /* private mode */
    }
    window.dispatchEvent(new Event('chosview:theme'));
  };
  return (
    <button
      type="button"
      onClick={toggle}
      className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line-strong px-2.5 text-[13px] text-text-2 hover:text-text"
      aria-label="Cambiar tema claro u oscuro"
    >
      <svg viewBox="0 0 20 20" className="size-4" aria-hidden>
        {theme === 'light' ? (
          <path d="M15 12.5A6 6 0 0 1 7.5 5a6 6 0 1 0 7.5 7.5Z" fill="currentColor" />
        ) : (
          <>
            <circle cx="10" cy="10" r="3.5" fill="currentColor" />
            <path
              d="M10 1.5v2M10 16.5v2M1.5 10h2M16.5 10h2M4 4l1.4 1.4M14.6 14.6 16 16M4 16l1.4-1.4M14.6 5.4 16 4"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </>
        )}
      </svg>
      <span className="max-sm:sr-only">{theme === 'light' ? 'Oscuro' : 'Claro'}</span>
    </button>
  );
}
