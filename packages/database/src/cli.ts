import { createSql } from './client.ts';
import { migrate } from './migrate.ts';
import { seedDataSources } from './seed.ts';

const cmd = process.argv[2] ?? 'migrate';
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
const sql = createSql(url, { max: 1 });
try {
  if (cmd === 'migrate') {
    const r = await migrate(sql);
    console.log(`migrations applied: ${r.applied.join(', ') || 'none'} (skipped ${r.skipped.length})`);
    const n = await seedDataSources(sql);
    console.log(`data sources upserted: ${n}`);
  } else if (cmd === 'seed') {
    console.log(`data sources upserted: ${await seedDataSources(sql)}`);
  } else {
    console.error(`unknown command ${cmd}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
