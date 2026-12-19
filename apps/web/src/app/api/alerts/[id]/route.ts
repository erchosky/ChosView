import { acknowledgeAlert } from '@chosview/database';
import { db } from '@/lib/server/db';
import { adminMutation } from '@/lib/server/handlers';

export const dynamic = 'force-dynamic';

export const POST = adminMutation(
  { action: 'alert.ack', uuidParams: ['id'], target: 'id' },
  async ({ params }) => ({
    ok: await acknowledgeAlert(db(), params.id!),
  }),
);
