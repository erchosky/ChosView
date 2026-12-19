import { z } from 'zod';
import { setSourceEnabled } from '@chosview/database';
import { db } from '@/lib/server/db';
import { adminMutation } from '@/lib/server/handlers';
import { HttpError } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

export const PUT = adminMutation(
  { action: 'source.toggle', body: z.object({ enabled: z.boolean() }), target: 'id' },
  async ({ params, body }) => {
    const id = params.id!;
    if (!/^[a-z0-9._-]{3,80}$/.test(id)) throw new HttpError(400, 'Fuente no válida');
    await setSourceEnabled(db(), id, body.enabled);
  },
);
