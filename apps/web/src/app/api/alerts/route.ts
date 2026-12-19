import { NextResponse } from 'next/server';
import { listAlerts } from '@chosview/database';
import { db } from '@/lib/server/db';
import { rateLimit, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';
const TYPES = new Set(['stream.online', 'stream.offline', 'anomaly.significant', 'source.degraded']);

export const GET = route(async (req: Request) => {
  await rateLimit(req.headers, 'alerts', 60, 60);
  const u = new URL(req.url);
  const type = u.searchParams.get('type');
  const alerts = await listAlerts(db(), {
    limit: 200,
    unacknowledgedOnly: u.searchParams.get('open') === '1',
    type: type && TYPES.has(type) ? type : null,
  });
  return NextResponse.json({ alerts });
});
