import { NextResponse } from 'next/server';
import { enqueueTask, getSession } from '@chosview/database';
import { db } from '@/lib/server/db';
import { HttpError, assertSameOrigin, rateLimit, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

/** Queue a (re)analysis of a session. Executed by the collector's task worker. */
export const POST = route(async (req: Request, ctx: { params: Promise<{ sessionId: string }> }) => {
  assertSameOrigin(req);
  await rateLimit(req.headers, 'analyze', 20, 3600);
  const { sessionId } = await ctx.params;
  const s = await getSession(db(), sessionId);
  if (!s) throw new HttpError(404, 'Sesión no encontrada');
  const provisional = s.status === 'live';
  const queued = await enqueueTask(
    db(),
    'analyze_session',
    { sessionId, provisional },
    { priority: 80, dedupeKey: `analyze:${sessionId}:${provisional ? 'provisional' : 'final'}` },
  );
  return NextResponse.json({ queued, provisional }, { status: 202 });
});
