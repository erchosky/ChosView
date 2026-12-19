import {
  type ChatMetricRow,
  type Sql,
  drainStagedChat,
  getOrCreateChatSalt,
  getSettings,
  isSourceEnabled,
  listJobs,
  liveSessionsFor,
  upsertChatMetrics,
} from '@chosview/database';
import {
  type AdapterSet,
  ChatAggregator,
  SimulatedAdapter,
  TwitchChatClient,
  fingerprint,
  hashSender,
  twitchEmoteOnly,
} from '@chosview/platform-adapters';
import type { CollectorEnv } from './env.ts';
import { log } from './log.ts';

/** Aggregation key: one bucket stream per live session. */
const keyOf = (channelId: string, sessionId: string): string => `${channelId}|${sessionId}`;
const parseKey = (key: string): { channelId: string; sessionId: string } => {
  const [channelId, sessionId] = key.split('|') as [string, string];
  return { channelId, sessionId };
};

interface LiveChatTarget {
  channelId: string;
  sessionId: string;
  /** Random per-session salt (see chat_session_salts); deleted when the session ends. */
  salt: string;
}

/**
 * Chat metrics pipeline. Only aggregated counts are persisted (see packages/platform-adapters/src/chat).
 *  - Twitch: documented IRC WebSocket with a user token (chat:read). Anonymous mode is experimental.
 *  - Kick: official webhooks (chat.message.sent) staged by the web app, already hashed with the session salt.
 *  - Simulated: synthetic counts when CHOSVIEW_SIMULATED_PLATFORMS=true.
 *
 * Sender and message fingerprints use a random salt per live session, so hashes from different
 * sessions cannot be linked, and they become unlinkable for everyone once the salt is deleted.
 */
export class ChatManager {
  private readonly twitchAgg = new ChatAggregator(60);
  private readonly kickAgg = new ChatAggregator(60);
  private irc: TwitchChatClient | null = null;
  private ircSource: string | null = null;
  private twitchTargets = new Map<string, LiveChatTarget>(); // login → target
  private kickSourceByKey = new Map<string, string>();
  private simMinute = 0;
  state: Record<string, unknown> = { twitch: 'disabled', kick: 'disabled' };

  constructor(
    private readonly sql: Sql,
    private readonly env: CollectorEnv,
    private readonly adapters: AdapterSet,
  ) {}

  async start(): Promise<void> {
    if (this.adapters.simulated) {
      this.state = { twitch: 'simulated', kick: 'simulated' };
      return;
    }
    let mode: 'authenticated' | 'anonymous' | null = null;
    if (this.env.TWITCH_CHAT_LOGIN && this.env.TWITCH_CHAT_TOKEN) mode = 'authenticated';
    else if (this.env.CHOSVIEW_EXPERIMENTAL_TWITCH_ANON_IRC === 'true') {
      const s = await getSettings(this.sql);
      if (s['experimental.twitch_anonymous_irc'] && (await isSourceEnabled(this.sql, 'twitch.irc.anonymous')))
        mode = 'anonymous';
    }
    if (mode) {
      this.ircSource = mode === 'authenticated' ? 'twitch.irc.authenticated' : 'twitch.irc.anonymous';
      this.irc = new TwitchChatClient({
        mode,
        login: this.env.TWITCH_CHAT_LOGIN,
        token: this.env.TWITCH_CHAT_TOKEN,
        onMessage: (m) => {
          const target = this.twitchTargets.get(m.channelLogin);
          if (!target) return;
          const fp = fingerprint(target.salt, m.text);
          this.twitchAgg.ingest({
            channelKey: keyOf(target.channelId, target.sessionId),
            senderHash: hashSender(target.salt, 'twitch', m.senderId),
            contentHash: fp.contentHash,
            shingles: fp.shingles,
            sentAt: m.sentAt,
            emoteOnly: twitchEmoteOnly(m.text, m.emotesTag),
          });
        },
        onState: (st, detail) => {
          this.state.twitch = detail ? `${st}: ${detail}` : st;
          log.info('twitch chat state', { state: st, detail });
        },
      });
      this.irc.start();
      this.state.twitch = `${mode}: connecting`;
    } else {
      this.state.twitch = 'not configured (TWITCH_CHAT_LOGIN / TWITCH_CHAT_TOKEN)';
    }
    this.state.kick =
      this.env.KICK_WEBHOOKS_ENABLED === 'true' ? 'webhooks' : 'not configured (KICK_WEBHOOKS_ENABLED)';
  }

  /** Join/part Twitch rooms to match live, chat-enabled monitoring jobs; refresh session salts. */
  async sync(): Promise<void> {
    const jobs = (await listJobs(this.sql)).filter(
      (j) => j.status === 'active' && j.chat_enabled && j.is_live,
    );
    const sessions = await liveSessionsFor(
      this.sql,
      jobs.map((j) => j.channel_id),
    );
    if (this.adapters.simulated) {
      await this.simulatedTick(jobs, sessions);
      return;
    }
    const targets = new Map<string, LiveChatTarget>();
    for (const j of jobs) {
      const session = sessions.get(j.channel_id);
      if (j.platform_id !== 'twitch' || !session) continue;
      const login = j.login.toLowerCase();
      const known = this.twitchTargets.get(login);
      if (known?.sessionId === session.id) {
        targets.set(login, known);
        continue;
      }
      const salt = await getOrCreateChatSalt(this.sql, session.id, j.channel_id);
      targets.set(login, { channelId: j.channel_id, sessionId: session.id, salt: salt.salt });
    }
    this.twitchTargets = targets;
    if (this.irc) {
      for (const l of this.irc.channels()) if (!targets.has(l)) this.irc.part(l);
      for (const l of targets.keys()) this.irc.join(l);
    }
  }

  private async simulatedTick(
    jobs: Awaited<ReturnType<typeof listJobs>>,
    sessions: Awaited<ReturnType<typeof liveSessionsFor>>,
  ): Promise<void> {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute === this.simMinute) return;
    this.simMinute = minute;
    const rows: ChatMetricRow[] = [];
    for (const j of jobs) {
      const adapter = this.adapters[j.platform_id];
      const session = sessions.get(j.channel_id);
      if (!(adapter instanceof SimulatedAdapter) || !session) continue;
      const c = adapter.chatFor(j.platform_channel_id);
      if (!c) continue;
      rows.push({
        channel_id: j.channel_id,
        session_id: session.id,
        bucket_start: new Date((minute - 1) * 60_000),
        bucket_seconds: 60,
        messages: c.messages,
        unique_chatters: c.chatters,
        new_chatters: Math.round(c.chatters * 0.1),
        repeated_messages: Math.round(c.messages * 0.08),
        avg_similarity: 0.2,
        emote_only: Math.round(c.messages * 0.15),
        source_id: 'simulated.platform',
      });
    }
    await upsertChatMetrics(this.sql, rows);
  }

  /** Persist closed buckets in one statement. */
  async flush(): Promise<number> {
    if (this.env.KICK_WEBHOOKS_ENABLED === 'true') {
      for (const m of await drainStagedChat(this.sql, new Date(Date.now() - 5_000))) {
        if (!m.sessionId) continue; // staged outside a live session: nothing to attribute it to
        const key = keyOf(m.channelId, m.sessionId);
        this.kickSourceByKey.set(key, m.sourceId);
        this.kickAgg.ingest({
          channelKey: key,
          senderHash: m.senderHash,
          contentHash: m.contentHash,
          shingles: m.shingles,
          sentAt: m.sentAt,
          emoteOnly: m.emoteOnly,
        });
      }
    }
    const now = new Date();
    const rows: ChatMetricRow[] = [];
    const collect = (agg: ChatAggregator, source: (key: string) => string | null) => {
      for (const b of agg.flush(now)) {
        const src = source(b.channelKey);
        if (!src) continue;
        const { channelId, sessionId } = parseKey(b.channelKey);
        rows.push({
          channel_id: channelId,
          session_id: sessionId,
          bucket_start: b.bucketStart,
          bucket_seconds: b.bucketSeconds,
          messages: b.messages,
          unique_chatters: b.uniqueChatters,
          new_chatters: b.newChatters,
          repeated_messages: b.repeatedMessages,
          avg_similarity: b.avgSimilarity,
          emote_only: b.emoteOnly,
          source_id: src,
        });
      }
    };
    collect(this.twitchAgg, () => this.ircSource);
    collect(this.kickAgg, (key) => this.kickSourceByKey.get(key) ?? 'kick.webhook.events');
    await upsertChatMetrics(this.sql, rows);
    return rows.length;
  }

  /** Forget the session's chatter identities (in-memory) when a stream ends. */
  sessionEnded(channelId: string, sessionId: string): void {
    const key = keyOf(channelId, sessionId);
    this.twitchAgg.resetSession(key);
    this.kickAgg.resetSession(key);
    this.kickSourceByKey.delete(key);
    for (const [login, t] of this.twitchTargets)
      if (t.sessionId === sessionId) this.twitchTargets.delete(login);
  }

  stop(): void {
    this.irc?.stop();
  }
}
