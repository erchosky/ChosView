import { type Sql, eventSubscriptionsByChannel, listJobs, upsertEventSubscription } from '@chosview/database';
import { type AdapterSet, KickAdapter, TwitchAdapter } from '@chosview/platform-adapters';
import type { CollectorEnv } from './env.ts';
import { log } from './log.ts';

const TWITCH_EVENTS = ['stream.online', 'stream.offline', 'channel.raid'] as const;

/** Keeps EventSub (Twitch) and webhook (Kick) subscriptions in sync with active monitoring jobs. */
export async function syncSubscriptions(sql: Sql, adapters: AdapterSet, env: CollectorEnv): Promise<void> {
  const jobs = (await listJobs(sql)).filter((j) => j.status === 'active');
  const twitchReady =
    adapters.twitch instanceof TwitchAdapter &&
    adapters.twitch.isConfigured() &&
    env.TWITCH_EVENTSUB_CALLBACK_URL.startsWith('https://') &&
    env.TWITCH_EVENTSUB_SECRET.length >= 10;
  const kickReady =
    adapters.kick instanceof KickAdapter &&
    adapters.kick.isConfigured() &&
    env.KICK_WEBHOOKS_ENABLED === 'true';
  if (!twitchReady && !kickReady) return;
  const existing = await eventSubscriptionsByChannel(
    sql,
    jobs.map((j) => j.channel_id),
  );

  if (twitchReady) {
    const tw = adapters.twitch as TwitchAdapter;
    for (const j of jobs.filter((x) => x.platform_id === 'twitch')) {
      const have = existing.get(j.channel_id) ?? new Set<string>();
      for (const type of TWITCH_EVENTS) {
        if (have.has(type)) continue;
        const condition: Record<string, string> =
          type === 'channel.raid'
            ? { to_broadcaster_user_id: j.platform_channel_id }
            : { broadcaster_user_id: j.platform_channel_id };
        try {
          const sub = await tw.createEventSubSubscription(
            type,
            condition,
            env.TWITCH_EVENTSUB_CALLBACK_URL,
            env.TWITCH_EVENTSUB_SECRET,
          );
          await upsertEventSubscription(sql, {
            id: sub.id,
            platform: 'twitch',
            channelId: j.channel_id,
            type,
            status: sub.status,
          });
        } catch (e) {
          log.warn('eventsub subscribe failed', { type, channel: j.login, error: (e as Error).message });
        }
      }
    }
  }

  if (kickReady) {
    const kk = adapters.kick as KickAdapter;
    for (const j of jobs.filter((x) => x.platform_id === 'kick')) {
      const have = existing.get(j.channel_id) ?? new Set<string>();
      const want = ['livestream.status.updated', ...(j.chat_enabled ? ['chat.message.sent'] : [])].filter(
        (e) => !have.has(e),
      );
      if (!want.length) continue;
      try {
        for (const r of await kk.subscribeEvents(j.platform_channel_id, want)) {
          if (r.subscription_id)
            await upsertEventSubscription(sql, {
              id: r.subscription_id,
              platform: 'kick',
              channelId: j.channel_id,
              type: r.name,
              status: 'enabled',
            });
          else if (r.error)
            log.warn('kick subscription error', { channel: j.login, event: r.name, error: r.error });
        }
      } catch (e) {
        log.warn('kick subscribe failed', { channel: j.login, error: (e as Error).message });
      }
    }
  }
}
