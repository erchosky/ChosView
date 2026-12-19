import 'server-only';
import { NextResponse } from 'next/server';
import type { z } from 'zod';
import { audit, isUuid } from '@chosview/database';
import { requireAdmin } from './auth';
import { db } from './db';
import { HttpError, assertSameOrigin, ipHash, readJson, route } from './security';

type Params = Record<string, string>;

interface AdminMutationOptions<S extends z.ZodType | undefined> {
  /** Audit action name, e.g. "watchlist.add". */
  action: string;
  /** zod schema for the JSON body; omit for body-less mutations. */
  body?: S;
  /** Route params that must be UUIDs (rejected with 400 otherwise). */
  uuidParams?: string[];
  /** Param used as the audit target. */
  target?: string;
}

type Body<S> = S extends z.ZodType ? z.infer<S> : undefined;

/**
 * Operator mutation pipeline shared by every admin route: same-origin check, operator session +
 * CSRF token, param and body validation, then the handler, then an audit-log entry.
 */
export function adminMutation<S extends z.ZodType | undefined = undefined>(
  opts: AdminMutationOptions<S>,
  handler: (a: { params: Params; body: Body<S>; actor: string }) => Promise<Record<string, unknown> | void>,
) {
  return route(async (req: Request, ctx: { params: Promise<Params> }) => {
    assertSameOrigin(req);
    const admin = await requireAdmin(req);
    const params = (await ctx.params) ?? {};
    for (const p of opts.uuidParams ?? [])
      if (!isUuid(params[p] ?? '')) throw new HttpError(400, 'Identificador no válido');
    let body = undefined as Body<S>;
    if (opts.body) {
      const parsed = opts.body.safeParse(await readJson(req));
      if (!parsed.success) throw new HttpError(400, 'Petición no válida');
      body = parsed.data as Body<S>;
    }
    const result = await handler({ params, body, actor: admin.username });
    await audit(db(), {
      actor: admin.username,
      action: opts.action,
      target: opts.target ? (params[opts.target] ?? null) : null,
      details: body && typeof body === 'object' ? (body as Record<string, unknown>) : {},
      ipHash: ipHash(req.headers),
    });
    return NextResponse.json(result ?? { ok: true });
  });
}
