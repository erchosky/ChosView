import { NextResponse } from 'next/server';
import { bucketStates, listDataSources, listHeartbeats, queueStats } from '@chosview/database';
import { db } from '@/lib/server/db';
import { engineHealth } from '@/lib/server/engine';
import { credentialStatus } from '@/lib/server/env';
import { adapters } from '@/lib/server/platforms';
import { rateLimit, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

/** Public operational status. Exposes which credentials exist (booleans), never their values. */
export const GET = route(async (req: Request) => {
  await rateLimit(req.headers, 'status', 30, 60);
  const sql = db();
  const [sources, heartbeats, queue, buckets, engine] = await Promise.all([
    listDataSources(sql),
    listHeartbeats(sql),
    queueStats(sql),
    bucketStates(sql),
    engineHealth(),
  ]);
  const a = adapters();
  return NextResponse.json({
    credentials: credentialStatus(),
    capabilities: [a.twitch.capabilities(), a.kick.capabilities()],
    engine,
    sources,
    heartbeats: heartbeats.map((h) => ({
      service: h.service,
      instance: h.instance,
      last_seen: h.last_seen,
      started_at: h.started_at,
    })),
    queue,
    buckets,
  });
});
