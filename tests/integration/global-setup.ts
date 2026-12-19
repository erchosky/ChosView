import postgres from 'postgres';
import { createSql, migrate, seedDataSources } from '@chosview/database';

/** Creates a fresh chosview_test database and applies migrations. Requires a reachable PostgreSQL. */
export default async function setup(): Promise<void> {
  const admin =
    process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://chosview:chosview_dev_only@localhost:5432/postgres';
  const url =
    process.env.TEST_DATABASE_URL ?? 'postgres://chosview:chosview_dev_only@localhost:5432/chosview_test';
  const name = new URL(url).pathname.slice(1);
  if (!/^[a-z0-9_]+_test$/.test(name))
    throw new Error('Refusing to reset a database whose name does not end in _test');
  const a = postgres(admin, { max: 1, onnotice: () => undefined });
  await a.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await a.unsafe(`CREATE DATABASE ${name}`);
  await a.end();
  const sql = createSql(url, { max: 1 });
  await migrate(sql);
  await seedDataSources(sql);
  await sql.end();
  process.env.TEST_DATABASE_URL = url;
}
