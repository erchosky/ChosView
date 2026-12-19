import { z } from 'zod';
import { getChannelById, setJobChat, setJobStatus } from '@chosview/database';
import { db } from '@/lib/server/db';
import { adminMutation } from '@/lib/server/handlers';
import { HttpError } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

const Body = z.object({ status: z.enum(['active', 'paused']).optional(), chat: z.boolean().optional() });

/** Operators can pause/resume jobs and toggle chat metrics. */
export const PATCH = adminMutation(
  { action: 'monitoring.update', body: Body, uuidParams: ['channelId'], target: 'channelId' },
  async ({ params, body }) => {
    const channelId = params.channelId!;
    if (!(await getChannelById(db(), channelId))) throw new HttpError(404, 'Canal no encontrado');
    if (body.status) await setJobStatus(db(), channelId, body.status);
    if (body.chat !== undefined) await setJobChat(db(), channelId, body.chat);
  },
);
