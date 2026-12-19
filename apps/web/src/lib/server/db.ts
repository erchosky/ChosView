import 'server-only';
import { type Sql, createSql } from '@chosview/database';

const g = globalThis as unknown as { __chosviewSql?: Sql };

export function db(): Sql {
  if (!g.__chosviewSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    g.__chosviewSql = createSql(url, { max: Number(process.env.DATABASE_POOL_MAX ?? 10) });
  }
  return g.__chosviewSql;
}
