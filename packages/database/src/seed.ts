import { readFile } from 'node:fs/promises';
import type { Sql } from './client.ts';
import { locateAsset } from './paths.ts';

interface SourceDef {
  id: string;
  platform: string | null;
  name: string;
  kind: string;
  method: string | null;
  endpoint: string | null;
  auth: string | null;
  refresh_hint_seconds: number | null;
  reliability: string | null;
  limitations: string | null;
  terms_notes: string | null;
  experimental?: boolean;
}

/** Upserts the data-source catalogue. Operational counters and the operator's enabled flag are preserved. */
export async function seedDataSources(
  sql: Sql,
  file = locateAsset('research/endpoints.json'),
): Promise<number> {
  const raw = JSON.parse(await readFile(file, 'utf8')) as { sources: SourceDef[] };
  for (const s of raw.sources) {
    const experimental = s.experimental === true;
    await sql`
      INSERT INTO data_sources (id, platform_id, name, kind, http_method, endpoint, auth, refresh_hint_seconds,
                                reliability, limitations, terms_notes, experimental, enabled)
      VALUES (${s.id}, ${s.platform}, ${s.name}, ${s.kind}, ${s.method}, ${s.endpoint}, ${s.auth},
              ${s.refresh_hint_seconds}, ${s.reliability}, ${s.limitations}, ${s.terms_notes}, ${experimental}, ${!experimental})
      ON CONFLICT (id) DO UPDATE SET
        platform_id = EXCLUDED.platform_id, name = EXCLUDED.name, kind = EXCLUDED.kind,
        http_method = EXCLUDED.http_method, endpoint = EXCLUDED.endpoint, auth = EXCLUDED.auth,
        refresh_hint_seconds = EXCLUDED.refresh_hint_seconds, reliability = EXCLUDED.reliability,
        limitations = EXCLUDED.limitations, terms_notes = EXCLUDED.terms_notes,
        experimental = EXCLUDED.experimental, updated_at = now()`;
  }
  return raw.sources.length;
}
