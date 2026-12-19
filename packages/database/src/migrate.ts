import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Sql } from './client.ts';
import { sha256Hex } from './integrity.ts';
import { locateAsset } from './paths.ts';

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

/**
 * Applies pending SQL migrations in lexical order, each in its own transaction.
 * Refuses to continue if an already-applied file was modified (checksum mismatch).
 * A session-level advisory lock serialises concurrent migrators (web + collector starting together).
 */
export async function migrate(
  sql: Sql,
  dir = locateAsset('packages/database/migrations'),
): Promise<MigrationResult> {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  const result: MigrationResult = { applied: [], skipped: [] };
  await sql.reserve().then(async (conn) => {
    try {
      await conn`SELECT pg_advisory_lock(727274)`;
      await conn`CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`;
      const rows = await conn<
        { name: string; checksum: string }[]
      >`SELECT name, checksum FROM schema_migrations`;
      const done = new Map(rows.map((r) => [r.name, r.checksum]));
      for (const file of files) {
        const body = await readFile(path.join(dir, file), 'utf8');
        const checksum = sha256Hex(body);
        const prior = done.get(file);
        if (prior) {
          if (prior !== checksum) throw new Error(`Migration ${file} was modified after being applied`);
          result.skipped.push(file);
          continue;
        }
        await conn.unsafe('BEGIN');
        try {
          await conn.unsafe(body);
          await conn`INSERT INTO schema_migrations (name, checksum) VALUES (${file}, ${checksum})`;
          await conn.unsafe('COMMIT');
          result.applied.push(file);
        } catch (err) {
          await conn.unsafe('ROLLBACK');
          throw new Error(`Migration ${file} failed: ${(err as Error).message}`, { cause: err });
        }
      }
    } finally {
      await conn`SELECT pg_advisory_unlock(727274)`.catch(() => undefined);
      conn.release();
    }
  });
  return result;
}
