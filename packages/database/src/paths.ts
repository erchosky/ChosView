import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Locates a repository asset (migrations, research catalogue) whether running from source,
 * from a Next.js standalone bundle or inside a container. CHOSVIEW_ROOT overrides detection.
 */
export function locateAsset(relative: string): string {
  const here = (() => {
    try {
      return path.dirname(fileURLToPath(import.meta.url));
    } catch {
      return process.cwd();
    }
  })();
  const candidates = [
    process.env.CHOSVIEW_ROOT,
    path.resolve(here, '../../..'),
    process.cwd(),
    path.resolve(process.cwd(), '../..'),
    '/app',
  ].filter((c): c is string => Boolean(c));
  for (const root of candidates) {
    const p = path.join(root, relative);
    if (existsSync(p)) return p;
  }
  throw new Error(`Cannot locate ${relative}; set CHOSVIEW_ROOT to the repository root`);
}
