import type { ChannelProfile, LiveStatus, Platform } from '@chosview/shared-types';
import type { AnySql } from '../client.ts';

export interface ChannelRow {
  id: string;
  platform_id: Platform;
  platform_channel_id: string;
  login: string;
  display_name: string;
  avatar_url: string | null;
  banner_url: string | null;
  description: string | null;
  broadcaster_type: string | null;
  verified: boolean | null;
  platform_created_at: Date | null;
  language: string | null;
  category_id: string | null;
  category_name: string | null;
  title: string | null;
  tags: string[];
  followers_count: number | null;
  followers_source: string | null;
  followers_at: Date | null;
  is_live: boolean | null;
  last_viewer_count: number | null;
  first_seen_at: Date;
  last_refreshed_at: Date;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string): boolean => UUID_RE.test(s);

function escapeLike(s: string): string {
  return s.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function upsertChannel(sql: AnySql, p: ChannelProfile): Promise<ChannelRow> {
  const createdAt = p.createdAt ? new Date(p.createdAt) : null;
  // A login can move to a different platform id (rename + reuse): park the old row's login first
  // so the (platform, lower(login)) unique index never blocks the fresh profile.
  await sql`UPDATE channels SET login = login || '~' || substr(id::text, 1, 8)
            WHERE platform_id = ${p.platform} AND lower(login) = lower(${p.login})
              AND platform_channel_id <> ${p.platformChannelId}`;
  const [row] = await sql<ChannelRow[]>`
    INSERT INTO channels (platform_id, platform_channel_id, login, display_name, avatar_url, banner_url, description,
                          broadcaster_type, verified, platform_created_at, language, category_id, category_name, title, tags)
    VALUES (${p.platform}, ${p.platformChannelId}, ${p.login}, ${p.displayName}, ${p.avatarUrl}, ${p.bannerUrl},
            ${p.description}, ${p.broadcasterType}, ${p.verified}, ${createdAt}, ${p.language}, ${p.categoryId},
            ${p.categoryName}, ${p.title}, ${p.tags})
    ON CONFLICT (platform_id, platform_channel_id) DO UPDATE SET
      login = EXCLUDED.login, display_name = EXCLUDED.display_name,
      avatar_url = COALESCE(EXCLUDED.avatar_url, channels.avatar_url),
      banner_url = COALESCE(EXCLUDED.banner_url, channels.banner_url),
      description = COALESCE(EXCLUDED.description, channels.description),
      broadcaster_type = COALESCE(EXCLUDED.broadcaster_type, channels.broadcaster_type),
      verified = COALESCE(EXCLUDED.verified, channels.verified),
      platform_created_at = COALESCE(EXCLUDED.platform_created_at, channels.platform_created_at),
      language = COALESCE(EXCLUDED.language, channels.language),
      category_id = COALESCE(EXCLUDED.category_id, channels.category_id),
      category_name = COALESCE(EXCLUDED.category_name, channels.category_name),
      title = COALESCE(EXCLUDED.title, channels.title),
      tags = EXCLUDED.tags,
      last_refreshed_at = now()
    RETURNING *`;
  return row!;
}

export async function setFollowers(
  sql: AnySql,
  channelId: string,
  count: number,
  source: string,
): Promise<void> {
  await sql`UPDATE channels SET followers_count = ${count}, followers_source = ${source}, followers_at = now() WHERE id = ${channelId}`;
}

export async function setLiveState(sql: AnySql, channelId: string, s: LiveStatus): Promise<void> {
  await sql`UPDATE channels SET is_live = ${s.isLive}, last_viewer_count = ${s.isLive ? s.viewerCount : null},
            title = COALESCE(${s.title}, title), category_id = COALESCE(${s.categoryId}, category_id),
            category_name = COALESCE(${s.categoryName}, category_name), last_refreshed_at = now()
            WHERE id = ${channelId}`;
}

export interface LiveStateRow {
  channelId: string;
  isLive: boolean;
  viewers: number | null;
  title: string | null;
  categoryId: string | null;
  categoryName: string | null;
}

/** Bulk version of setLiveState: one statement for a whole polling batch. */
export async function setLiveStates(sql: AnySql, rows: LiveStateRow[]): Promise<void> {
  if (!rows.length) return;
  await sql`
    UPDATE channels c SET is_live = v.is_live, last_viewer_count = CASE WHEN v.is_live THEN v.viewers END,
      title = COALESCE(v.title, c.title), category_id = COALESCE(v.category_id, c.category_id),
      category_name = COALESCE(v.category_name, c.category_name), last_refreshed_at = now()
    FROM unnest(${rows.map((r) => r.channelId)}::uuid[], ${rows.map((r) => r.isLive)}::bool[], ${rows.map((r) => r.viewers)}::int[],
                ${rows.map((r) => r.title)}::text[], ${rows.map((r) => r.categoryId)}::text[], ${rows.map((r) => r.categoryName)}::text[])
         AS v(id, is_live, viewers, title, category_id, category_name)
    WHERE c.id = v.id`;
}

export async function getChannelByLogin(
  sql: AnySql,
  platform: Platform,
  login: string,
): Promise<ChannelRow | null> {
  const [row] = await sql<
    ChannelRow[]
  >`SELECT * FROM channels WHERE platform_id = ${platform} AND lower(login) = lower(${login})`;
  return row ?? null;
}

export async function getChannelByPlatformId(
  sql: AnySql,
  platform: Platform,
  platformChannelId: string,
): Promise<ChannelRow | null> {
  const [row] = await sql<
    ChannelRow[]
  >`SELECT * FROM channels WHERE platform_id = ${platform} AND platform_channel_id = ${platformChannelId}`;
  return row ?? null;
}

export async function getChannelById(sql: AnySql, id: string): Promise<ChannelRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await sql<ChannelRow[]>`SELECT * FROM channels WHERE id = ${id}`;
  return row ?? null;
}

export async function getChannelsByIds(sql: AnySql, ids: string[]): Promise<ChannelRow[]> {
  const valid = ids.filter(isUuid);
  if (!valid.length) return [];
  return sql<ChannelRow[]>`SELECT * FROM channels WHERE id = ANY(${valid}::uuid[])`;
}

/** Prefix search over channels ChosView already knows (complements platform search; Kick has none). */
export async function searchLocalChannels(
  sql: AnySql,
  prefix: string,
  platform: Platform | 'all',
  limit = 8,
): Promise<ChannelRow[]> {
  const like = escapeLike(prefix) + '%';
  return sql<ChannelRow[]>`
    SELECT * FROM channels
    WHERE (${platform} = 'all' OR platform_id = ${platform})
      AND (lower(login) LIKE ${like} OR lower(display_name) LIKE ${like})
      AND login NOT LIKE '%~%'
    ORDER BY is_live DESC NULLS LAST, last_viewer_count DESC NULLS LAST, login
    LIMIT ${limit}`;
}

export interface ExplorerRow extends ChannelRow {
  monitored: boolean;
  watchlisted: boolean;
  sessions: number;
  samples: number;
  last_score: number | null;
  last_classification: string | null;
}

export interface ExplorerQuery {
  platform: Platform | 'all';
  liveOnly: boolean;
  monitoredOnly: boolean;
  q: string;
  sort: 'viewers' | 'name' | 'score' | 'recent';
  limit: number;
  offset: number;
}

export async function listKnownChannels(sql: AnySql, opts: ExplorerQuery): Promise<ExplorerRow[]> {
  const like = '%' + escapeLike(opts.q) + '%';
  // The id breaks ties, so rows do not repeat or go missing between pages.
  const order =
    opts.sort === 'name'
      ? sql`c.login ASC, c.id`
      : opts.sort === 'score'
        ? sql`r.score DESC NULLS LAST, c.id`
        : opts.sort === 'recent'
          ? sql`c.last_refreshed_at DESC, c.id`
          : sql`c.is_live DESC NULLS LAST, c.last_viewer_count DESC NULLS LAST, c.id`;
  const lastRun = sql`
    LEFT JOIN LATERAL (SELECT score, classification FROM analysis_runs ar WHERE ar.channel_id = c.id
                       ORDER BY created_at DESC LIMIT 1) r ON true`;
  // Pick the page first: per-channel aggregates are then computed for its rows only, not for every channel.
  return sql<ExplorerRow[]>`
    WITH page AS MATERIALIZED (
      SELECT c.id, COALESCE(m.status = 'active', false) AS monitored
      FROM channels c
      LEFT JOIN monitoring_jobs m ON m.channel_id = c.id
      ${opts.sort === 'score' ? lastRun : sql``}
      WHERE (${opts.platform} = 'all' OR c.platform_id = ${opts.platform})
        AND (NOT ${opts.liveOnly} OR c.is_live IS TRUE)
        AND (NOT ${opts.monitoredOnly} OR m.status = 'active')
        AND (lower(c.login) LIKE ${like} OR lower(c.display_name) LIKE ${like})
        AND c.login NOT LIKE '%~%'
      ORDER BY ${order}
      LIMIT ${opts.limit} OFFSET ${opts.offset}
    )
    SELECT c.*, page.monitored, (w.id IS NOT NULL) AS watchlisted,
      COALESCE(st.sessions, 0) AS sessions, COALESCE(st.samples, 0) AS samples,
      r.score AS last_score, r.classification AS last_classification
    FROM page JOIN channels c ON c.id = page.id
    LEFT JOIN watchlist_entries w ON w.channel_id = c.id
    LEFT JOIN LATERAL (SELECT count(*)::int AS sessions, sum(sample_count)::int AS samples
                       FROM stream_sessions s WHERE s.channel_id = c.id) st ON true
    ${lastRun}
    ORDER BY ${order}`;
}
