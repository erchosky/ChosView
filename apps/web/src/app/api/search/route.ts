import { NextResponse } from 'next/server';
import { SearchQuerySchema } from '@chosview/shared-types';
import { searchChannels } from '@/lib/server/channels';
import { HttpError, rateLimit, route } from '@/lib/server/security';

export const dynamic = 'force-dynamic';

export const GET = route(async (req: Request) => {
  await rateLimit(req.headers, 'search', 60, 60);
  const url = new URL(req.url);
  const parsed = SearchQuerySchema.safeParse({
    q: url.searchParams.get('q') ?? '',
    platform: url.searchParams.get('platform') ?? 'all',
  });
  if (!parsed.success) throw new HttpError(400, 'Consulta no válida');
  const result = await searchChannels(parsed.data.q, parsed.data.platform);
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, max-age=30' } });
});
