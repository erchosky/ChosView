'use client';
import { usePathname } from 'next/navigation';
import { SearchConsole } from './SearchConsole';

/** Compact search for the top bar; hidden on the home page, which already has the large search. */
export function TopbarSearch() {
  const path = usePathname();
  if (path === '/') return <div className="min-w-0 flex-1" />;
  return <SearchConsole variant="compact" />;
}
