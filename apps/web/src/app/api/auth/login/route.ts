import { NextResponse } from 'next/server';
import { z } from 'zod';
import { audit } from '@chosview/database';
import { login } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { HttpError, assertSameOrigin, ipHash, rateLimit, readJson, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';
const Body = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(256) });

export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  await rateLimit(req.headers, 'login', 8, 900);
  const body = Body.safeParse(await readJson(req, 2000));
  if (!body.success) throw new HttpError(400, 'Petición no válida');
  const r = await login(body.data.username, body.data.password, {
    ipHash: ipHash(req.headers),
    userAgent: req.headers.get('user-agent'),
  });
  await audit(db(), {
    actor: body.data.username.slice(0, 64),
    action: r ? 'auth.login' : 'auth.login_failed',
    ipHash: ipHash(req.headers),
  });
  if (!r) throw new HttpError(401, 'Usuario o contraseña incorrectos');
  return NextResponse.json({ username: r.username, role: r.role, csrf: r.csrf });
});
