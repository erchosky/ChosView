import { NextResponse } from 'next/server';
import { logout } from '@/lib/server/auth';
import { assertSameOrigin, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

export const POST = route(async (req: Request) => {
  assertSameOrigin(req);
  await logout();
  return NextResponse.json({ ok: true });
});
