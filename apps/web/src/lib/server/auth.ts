import 'server-only';
import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { createUserSession, deleteUserSession, findUser, getUserSession } from '@chosview/database';
import { db } from './db';
import { env } from './env';
import { HttpError } from './security';

const scrypt = promisify(scryptCb) as (
  pw: string,
  salt: Buffer,
  len: number,
  opts: { N: number; r: number; p: number },
) => Promise<Buffer>;
const PARAMS = { N: 2 ** 15, r: 8, p: 1 };
export const SESSION_COOKIE = env.secureCookies ? '__Host-chosview_session' : 'chosview_session';
const TTL = 8 * 3600;

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 32, { ...PARAMS, maxmem: 64 * 1024 * 1024 } as never);
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, key] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const got = await scrypt(pw, Buffer.from(salt, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  } as never);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export async function login(
  username: string,
  password: string,
  meta: { ipHash: string; userAgent: string | null },
) {
  const user = await findUser(db(), username);
  // Always run a hash to keep timing similar for unknown users.
  const ok = user
    ? await verifyPassword(password, user.password_hash)
    : (await hashPassword(password), false);
  if (!user || !ok) return null;
  const token = randomBytes(32).toString('base64url');
  const csrf = randomBytes(24).toString('base64url');
  await createUserSession(db(), {
    idHash: sha(token),
    userId: user.id,
    csrfToken: csrf,
    ttlSeconds: TTL,
    ipHash: meta.ipHash,
    userAgent: meta.userAgent,
  });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: env.secureCookies,
    path: '/',
    maxAge: TTL,
  });
  return { username: user.username, role: user.role, csrf };
}

/** Session lookup, memoised per request (layouts, pages and components share one DB round trip). */
export const currentUser = cache(async function currentUser(): Promise<{
  username: string;
  role: 'admin' | 'analyst';
  csrf: string;
} | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  const s = await getUserSession(db(), sha(token));
  return s ? { username: s.username, role: s.role, csrf: s.csrf_token } : null;
});

export async function logout(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await deleteUserSession(db(), sha(token));
  jar.delete(SESSION_COOKIE);
}

/** Admin-only mutation: valid session + CSRF token header (double-submit tied to the server session). */
export async function requireAdmin(req: Request): Promise<{ username: string }> {
  const u = await currentUser();
  if (!u || u.role !== 'admin') throw new HttpError(401, 'Requiere iniciar sesión como operador');
  const header = req.headers.get('x-chosview-csrf') ?? '';
  const a = Buffer.from(header);
  const b = Buffer.from(u.csrf);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(403, 'Token CSRF no válido');
  return { username: u.username };
}
