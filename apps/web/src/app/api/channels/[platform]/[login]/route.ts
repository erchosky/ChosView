import { NextResponse } from 'next/server';
import { PlatformSchema } from '@chosview/shared-types';
import { resolveChannel } from '@/lib/server/channels';
import { HttpError, rateLimit, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

export const GET = route(
  async (req: Request, ctx: { params: Promise<{ platform: string; login: string }> }) => {
    await rateLimit(req.headers, 'profile', 60, 60);
    const { platform, login } = await ctx.params;
    const p = PlatformSchema.safeParse(platform);
    if (!p.success) throw new HttpError(404, 'Plataforma desconocida');
    const r = await resolveChannel(p.data, login);
    if (r.status === 'invalid') throw new HttpError(400, 'Nombre de canal no válido');
    if (r.status === 'not_found') throw new HttpError(404, 'El canal no existe en la plataforma');
    if (r.status === 'unavailable') throw new HttpError(503, `Plataforma no disponible (${r.code})`);
    return NextResponse.json({ channel: r.channel, refreshed: r.refreshed, warning: r.warning });
  },
);
