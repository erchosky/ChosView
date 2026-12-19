import { NextResponse } from 'next/server';
import { db } from '@/lib/server/db';

export const dynamic = 'force-dynamic';

/** Liveness + readiness (database reachable). */
export async function GET() {
  try {
    await db()`SELECT 1`;
    return NextResponse.json({ status: 'ok', db: true });
  } catch {
    return NextResponse.json({ status: 'degraded', db: false }, { status: 503 });
  }
}
