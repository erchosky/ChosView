import { NextResponse } from 'next/server';
import { z } from 'zod';
import { PlatformSchema } from '@chosview/shared-types';
import {
  audit,
  countActiveJobs,
  ensureMonitoringJob,
  getJobForChannel,
  getSettings,
  triggerJobNow,
} from '@chosview/database';
import { currentUser } from '@/lib/server/auth';
import { resolveChannel } from '@/lib/server/channels';
import { db } from '@/lib/server/db';
import { HttpError, assertSameOrigin, ipHash, rateLimit, readJson, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

const Body = z.object({
  platform: PlatformSchema,
  login: z.string().min(1).max(25),
  chat: z.boolean().default(false),
});

/** Any visitor may start monitoring a public channel. Abuse is bounded by a per-IP hourly quota and a global cap. */
export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  const body = Body.safeParse(await readJson(req));
  if (!body.success) throw new HttpError(400, 'Petición no válida');
  const sql = db();
  const settings = await getSettings(sql);
  const user = await currentUser();
  const r = await resolveChannel(body.data.platform, body.data.login);
  if (r.status === 'invalid') throw new HttpError(400, 'Nombre de canal no válido');
  if (r.status === 'not_found') throw new HttpError(404, 'El canal no existe en la plataforma');
  if (r.status !== 'ok') throw new HttpError(503, 'La plataforma no está disponible ahora');
  const existing = await getJobForChannel(sql, r.channel.id);
  if (!existing || existing.status !== 'active') {
    if (!user)
      await rateLimit(req.headers, 'monitor', settings['monitoring.visitor_requests_per_hour'], 3600);
    if ((await countActiveJobs(sql)) >= settings['monitoring.max_active_jobs'] && !user)
      throw new HttpError(429, 'Se ha alcanzado el máximo de canales monitorizados de esta instancia.');
  }
  const { job, created } = await ensureMonitoringJob(sql, r.channel.id, {
    requestedBy: user?.role === 'admin' ? 'admin' : 'visitor',
    chat: body.data.chat,
    liveIntervalS: settings['monitoring.default_live_interval_s'],
  });
  await triggerJobNow(sql, r.channel.id);
  await audit(sql, {
    actor: user?.username ?? 'visitor',
    action: created ? 'monitoring.start' : 'monitoring.resume',
    target: r.channel.id,
    ipHash: ipHash(req.headers),
  });
  return NextResponse.json({ job, created }, { status: created ? 201 : 200 });
});
