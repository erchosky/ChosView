import { NextResponse } from 'next/server';
import { channelSeries, getChannelById } from '@chosview/database';
import { db } from '@/lib/server/db';
import { HttpError, parseRange, rateLimit, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

export const GET = route(async (req: Request, ctx: { params: Promise<{ channelId: string }> }) => {
  await rateLimit(req.headers, 'series', 120, 60);
  const { channelId } = await ctx.params;
  const ch = await getChannelById(db(), channelId);
  if (!ch) throw new HttpError(404, 'Canal no encontrado');
  const { from, to } = parseRange(new URL(req.url), 86400_000);
  const points = await channelSeries(db(), channelId, from, to);
  return NextResponse.json({
    channelId,
    from,
    to,
    points,
    provenance: 'calculated from official samples collected by ChosView',
  });
});
