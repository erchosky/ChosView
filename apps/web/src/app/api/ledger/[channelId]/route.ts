import { NextResponse } from 'next/server';
import { getChannelById, verifyLedger } from '@chosview/database';
import { db } from '@/lib/server/db';
import { HttpError, rateLimit, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

/** Recomputes the hash chain of a channel's evidence ledger. */
export const GET = route(async (req: Request, ctx: { params: Promise<{ channelId: string }> }) => {
  await rateLimit(req.headers, 'ledger', 30, 60);
  const { channelId } = await ctx.params;
  if (!(await getChannelById(db(), channelId))) throw new HttpError(404, 'Canal no encontrado');
  return NextResponse.json(await verifyLedger(db(), channelId));
});
