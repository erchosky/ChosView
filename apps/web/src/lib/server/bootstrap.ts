import { migrate, seedDataSources, upsertUser, findUser, audit } from '@chosview/database';
import { db } from './db';
import { hashPassword, verifyPassword } from './auth';

/** Runs once per server start: migrations, data-source catalogue, operator account from env. */
export async function bootstrap(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    console.warn('[chosview] DATABASE_URL not set — skipping bootstrap');
    return;
  }
  const production = process.env.NODE_ENV === 'production';
  if ((process.env.CHOSVIEW_HASH_SALT ?? '').length < 16)
    (production ? console.error : console.warn)(
      '[chosview] CHOSVIEW_HASH_SALT missing or shorter than 16 characters: IP hashes use a random per-process key',
    );
  try {
    const sql = db();
    const r = await migrate(sql);
    await seedDataSources(sql);
    const user = process.env.CHOSVIEW_ADMIN_USERNAME || 'admin';
    const pw = process.env.CHOSVIEW_ADMIN_PASSWORD;
    if (pw && pw.length < 12 && production) {
      // A weak operator password is refused outright in production (the account is not (re)provisioned).
      console.error(
        '[chosview] CHOSVIEW_ADMIN_PASSWORD must be at least 12 characters; operator not provisioned',
      );
    } else if (pw) {
      if (pw.length < 12) console.warn('[chosview] CHOSVIEW_ADMIN_PASSWORD should be at least 12 characters');
      const existing = await findUser(sql, user);
      if (!existing || !(await verifyPassword(pw, existing.password_hash))) {
        await upsertUser(sql, user, await hashPassword(pw), 'admin');
        await audit(sql, { actor: 'system', action: 'admin.provisioned', target: user });
      }
    }
    console.log(
      JSON.stringify({
        level: 'info',
        service: 'web',
        msg: 'bootstrap complete',
        migrationsApplied: r.applied.length,
      }),
    );
  } catch (e) {
    console.error(
      JSON.stringify({
        level: 'error',
        service: 'web',
        msg: 'bootstrap failed',
        error: (e as Error).message,
      }),
    );
  }
}
