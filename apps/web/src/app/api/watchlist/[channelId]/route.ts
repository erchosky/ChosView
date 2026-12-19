import { z } from 'zod';
import { addToWatchlist, ensureMonitoringJob, getChannelById, removeFromWatchlist } from '@chosview/database';
import { db } from '@/lib/server/db';
import { adminMutation } from '@/lib/server/handlers';
import { HttpError } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

const Body = z.object({ notifyLive: z.boolean().default(true), notifyAnomaly: z.boolean().default(true) });

/** Permanent watchlist (operator): implies monitoring and enables alerts. */
export const PUT = adminMutation(
  { action: 'watchlist.add', body: Body, uuidParams: ['channelId'], target: 'channelId' },
  async ({ params, body }) => {
    const channelId = params.channelId!;
    if (!(await getChannelById(db(), channelId))) throw new HttpError(404, 'Canal no encontrado');
    await addToWatchlist(db(), channelId, body.notifyLive, body.notifyAnomaly);
    await ensureMonitoringJob(db(), channelId, { requestedBy: 'watchlist', priority: 70 });
  },
);

export const DELETE = adminMutation(
  { action: 'watchlist.remove', uuidParams: ['channelId'], target: 'channelId' },
  async ({ params }) => {
    await removeFromWatchlist(db(), params.channelId!);
  },
);
