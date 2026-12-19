import { NextResponse } from 'next/server';
import { channelSeries, getChannelById } from '@chosview/database';
import { db } from '@/lib/server/db';
import { HttpError, rateLimit, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

export const GET = route(async (req: Request, ctx: { params: Promise<{ channelId: string }> }) => {
  await rateLimit(req.headers, 'series', 120, 60);
  const { channelId } = await ctx.params;
  const ch = await getChannelById(db(), channelId);
  if (!ch) throw new HttpError(404, 'Canal no encontrado');
  const u = new URL(req.url);
  const to = u.searchParams.get('to') ? new Date(u.searchParams.get('to')!) : new Date();
  const from = u.searchParams.get('from')
    ? new Date(u.searchParams.get('from')!)
    : new Date(to.getTime() - 86400_000);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to)
    throw new HttpError(400, 'Rango no válido');
  const points = await channelSeries(db(), channelId, from, to);
  return NextResponse.json({
    channelId,
    from,
    to,
    points,
    provenance: 'calculated from official samples collected by ChosView',
  });
});
