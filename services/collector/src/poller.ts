import type { LiveStatus, Platform } from '@chosview/shared-types';
import {
  type ClaimedJob,
  type LiveStateRow,
  type NewSample,
  type SessionRow,
  type SettingsMap,
  type Sql,
  claimDueJobs,
  closeSession,
  completeJobs,
  createAlert,
  deleteChatSalt,
  enqueueTask,
  failJobs,
  getChannelById,
  getSettings,
  getWatchEntry,
  insertEvent,
  lastSamples,
  liveSessionsFor,
  openSession,
  recordSamples,
  refreshSessionAggregates,
  releaseJobs,
  setLiveStates,
  updateSessionMeta,
} from '@chosview/database';
import { type PlatformAdapter, isPlatformError } from '@chosview/platform-adapters';
import { log } from './log.ts';

/** Consecutive identical values (with a non-trivial audience) after which a sample is flagged as possibly cached. */
export const STALE_REPEAT_THRESHOLD = 4;
/** Consecutive polls in which a live channel is absent before its session is closed (avoids flaps). */
export const OFFLINE_CONFIRMATIONS = 2;

export interface PollStats {
  polls: number;
  samples: number;
  errors: number;
  lastPollAt: string | null;
  lastError: string | null;
}

export interface SessionEndHook {
  (channelId: string, sessionId: string, platform: Platform, login: string): void;
}

/** Pure staleness rule, exported for tests. */
export function staleVerdict(
  previous: number[],
  current: number,
  cacheHeaders: Record<string, string> | undefined,
  intervalS: number,
): { stale: boolean; reason: string | null } {
  const age = Number(cacheHeaders?.age ?? NaN);
  if (Number.isFinite(age) && age > intervalS) return { stale: true, reason: `cache_age:${age}s` };
  if (
    current > 50 &&
    previous.length >= STALE_REPEAT_THRESHOLD - 1 &&
    previous.slice(0, STALE_REPEAT_THRESHOLD - 1).every((v) => v === current)
  ) {
    return { stale: true, reason: `identical_repeat:${STALE_REPEAT_THRESHOLD}` };
  }
  return { stale: false, reason: null };
}

interface PollContext {
  sourceId: string;
  fetchedAt: Date;
  latencyMs: number;
  cacheHeaders?: Record<string, string>;
}

interface JobOutcome {
  /** null = leave the channel row untouched (offline not yet confirmed). */
  state: LiveStateRow | null;
  /** Sample to store; written together with the rest of the batch. */
  sample: NewSample | null;
  nextInSeconds: number;
}

const SETTINGS_TTL_MS = 60_000;

/**
 * Polls one platform. Per batch: 1 claim + 1 API call + 1 live-session lookup + 1 bulk sample insert
 * + 1 bulk channel update + 1 bulk job completion; per live channel in the steady state: no statements.
 */
export class PlatformPoller {
  readonly stats: PollStats = { polls: 0, samples: 0, errors: 0, lastPollAt: null, lastError: null };
  private readonly misses = new Map<string, number>();
  private readonly lastProvisional = new Map<string, number>();
  /** Recent viewer counts per channel (newest first) for the staleness rule; seeded from the DB once. */
  private readonly recent = new Map<string, { session: string; values: number[] }>();
  private settings: { value: SettingsMap; at: number } | null = null;

  constructor(
    private readonly sql: Sql,
    private readonly adapter: PlatformAdapter,
    private readonly worker: string,
    private readonly onSessionEnd: SessionEndHook,
  ) {}

  get platform(): Platform {
    return this.adapter.platform;
  }

  private async cachedSettings(): Promise<SettingsMap> {
    if (!this.settings || Date.now() - this.settings.at > SETTINGS_TTL_MS) {
      this.settings = { value: await getSettings(this.sql), at: Date.now() };
    }
    return this.settings.value;
  }

  /** One polling round: claims due jobs (batched), fetches live status, records results. Returns jobs processed. */
  async tick(): Promise<number> {
    if (!this.adapter.isConfigured()) return 0;
    const jobs = await claimDueJobs(this.sql, this.platform, this.worker, this.adapter.liveBatchSize);
    if (!jobs.length) return 0;
    let live: Awaited<ReturnType<PlatformAdapter['getLiveStatus']>>;
    try {
      live = await this.adapter.getLiveStatus(
        jobs.map((j) => j.platform_channel_id),
        { priority: 'background', maxWaitMs: 8000 },
      );
    } catch (e) {
      this.stats.errors++;
      this.stats.lastError = (e as Error).message;
      if (isPlatformError(e) && e.code === 'rate_limited') {
        await releaseJobs(
          this.sql,
          jobs.map((j) => j.id),
          Math.ceil((e.retryAfterMs ?? 30_000) / 1000),
        );
      } else {
        await failJobs(
          this.sql,
          jobs.map((j) => j.id),
          (e as Error).message,
        );
      }
      log.warn('poll failed', { platform: this.platform, jobs: jobs.length, error: (e as Error).message });
      return jobs.length;
    }
    this.stats.polls++;
    this.stats.lastPollAt = new Date().toISOString();
    const sessions = await liveSessionsFor(
      this.sql,
      jobs.map((j) => j.channel_id),
    );
    const handled: { job: ClaimedJob; outcome: JobOutcome }[] = [];
    for (const job of jobs) {
      try {
        const outcome = await this.handle(
          job,
          live.value.get(job.platform_channel_id) ?? null,
          live,
          sessions.get(job.channel_id) ?? null,
        );
        handled.push({ job, outcome });
      } catch (e) {
        await this.jobFailed(job, e as Error);
      }
    }
    const stored = await this.storeSamples(handled);
    await setLiveStates(
      this.sql,
      stored.flatMap(({ outcome }) => (outcome.state ? [outcome.state] : [])),
    );
    await completeJobs(
      this.sql,
      stored.map(({ job, outcome }) => ({ id: job.id, nextInSeconds: outcome.nextInSeconds })),
    );
    return jobs.length;
  }

  private async jobFailed(job: ClaimedJob, e: Error): Promise<void> {
    this.stats.errors++;
    this.stats.lastError = e.message;
    await failJobs(this.sql, [job.id], e.message);
    log.error('job handling failed', { channel: job.login, error: e.message });
  }

  /**
   * Stores the samples of the batch in one statement. If it is rejected, each sample is retried on its own
   * so that one bad row only fails its own job. Returns the jobs that went well.
   */
  private async storeSamples<T extends { job: ClaimedJob; outcome: JobOutcome }>(handled: T[]): Promise<T[]> {
    const samples = handled.flatMap(({ outcome }) => (outcome.sample ? [outcome.sample] : []));
    try {
      this.samplesStored(samples, await recordSamples(this.sql, samples));
      return handled;
    } catch (e) {
      log.warn('bulk sample insert failed, retrying one by one', { error: (e as Error).message });
    }
    const ok: T[] = [];
    for (const h of handled) {
      try {
        if (h.outcome.sample)
          this.samplesStored([h.outcome.sample], await recordSamples(this.sql, [h.outcome.sample]));
        ok.push(h);
      } catch (e) {
        await this.jobFailed(h.job, e as Error);
      }
    }
    return ok;
  }

  private samplesStored(samples: NewSample[], inserted: Set<string>): void {
    for (const s of samples) {
      if (!inserted.has(s.channelId)) continue;
      this.stats.samples++;
      const values = this.recent.get(s.channelId)?.values;
      if (!values) continue;
      values.unshift(s.viewerCount);
      values.length = Math.min(values.length, STALE_REPEAT_THRESHOLD);
    }
  }

  private async handle(
    job: ClaimedJob,
    status: LiveStatus | null,
    live: PollContext,
    current: SessionRow | null,
  ): Promise<JobOutcome> {
    const channelId = job.channel_id;
    const now = live.fetchedAt;

    if (status?.isLive) {
      this.misses.delete(channelId);
      // Without a platform stream id or start time, stay on the open session instead of inventing a new key.
      const key =
        status.streamKey ??
        (status.startedAt
          ? `start:${status.startedAt}`
          : (current?.platform_stream_key ?? `observed:${now.toISOString()}`));
      let session = current;
      if (current && current.platform_stream_key !== key) {
        // A new broadcast started without us seeing the channel go offline.
        await this.endSession(job, current.id, now, 'new_stream_key');
        session = null;
      }
      if (!session) {
        const opened = await openSession(this.sql, {
          channelId,
          key,
          startedAt: status.startedAt ? new Date(status.startedAt) : now,
          title: status.title,
          categoryId: status.categoryId,
          categoryName: status.categoryName,
          language: status.language,
        });
        session = opened.session;
        if (opened.created) await this.onlineEvent(job, session.id, status, live.sourceId);
      } else {
        await this.recordChanges(job, session, status, now, live.sourceId);
      }

      let sample: NewSample | null = null;
      if (status.viewerCount !== null) {
        const previous = await this.recentValues(channelId, session.id);
        const verdict = staleVerdict(previous, status.viewerCount, live.cacheHeaders, job.live_interval_s);
        sample = {
          channelId,
          sessionId: session.id,
          sampledAt: now,
          viewerCount: status.viewerCount,
          sourceId: live.sourceId,
          latencyMs: live.latencyMs,
          isStale: verdict.stale,
          staleReason: verdict.reason,
          categoryId: status.categoryId,
        };
      }
      await this.maybeProvisional(session.id);
      return {
        state: {
          channelId,
          isLive: true,
          viewers: status.viewerCount,
          title: status.title,
          categoryId: status.categoryId,
          categoryName: status.categoryName,
        },
        sample,
        nextInSeconds: job.live_interval_s,
      };
    }

    // Offline (absent from the live list).
    const offline: LiveStateRow = {
      channelId,
      isLive: false,
      viewers: null,
      title: null,
      categoryId: null,
      categoryName: null,
    };
    if (current) {
      const misses = (this.misses.get(channelId) ?? 0) + 1;
      this.misses.set(channelId, misses);
      const lastAt = current.last_sample_at?.getTime() ?? current.started_at.getTime();
      if (misses < OFFLINE_CONFIRMATIONS && now.getTime() - lastAt <= 5 * job.live_interval_s * 1000) {
        // Not confirmed yet: keep the channel marked live and re-check soon.
        return { state: null, sample: null, nextInSeconds: Math.min(job.live_interval_s, 30) };
      }
      this.misses.delete(channelId);
      await this.endSession(job, current.id, now, 'absent_from_api');
    }
    return { state: offline, sample: null, nextInSeconds: job.offline_interval_s };
  }

  /** Category/title changes and collection gaps (events), plus session metadata — only when something changed. */
  private async recordChanges(
    job: ClaimedJob,
    session: SessionRow,
    status: LiveStatus,
    now: Date,
    sourceId: string,
  ): Promise<void> {
    const channelId = job.channel_id;
    const categoryChanged = Boolean(
      status.categoryId && session.category_id && status.categoryId !== session.category_id,
    );
    const titleChanged = Boolean(status.title && session.title && status.title !== session.title);
    if (categoryChanged) {
      await insertEvent(this.sql, {
        channelId,
        sessionId: session.id,
        occurredAt: now,
        type: 'category_change',
        payload: { from: session.category_name, to: status.categoryName },
        sourceId,
        dedupeKey: `cat:${session.id}:${status.categoryId}:${now.toISOString().slice(0, 16)}`,
      });
    }
    if (titleChanged) {
      await insertEvent(this.sql, {
        channelId,
        sessionId: session.id,
        occurredAt: now,
        type: 'title_change',
        payload: {},
        sourceId,
        dedupeKey: `title:${session.id}:${now.toISOString().slice(0, 16)}`,
      });
    }
    if (
      session.last_sample_at &&
      now.getTime() - session.last_sample_at.getTime() > 3 * job.live_interval_s * 1000
    ) {
      await insertEvent(this.sql, {
        channelId,
        sessionId: session.id,
        occurredAt: session.last_sample_at,
        type: 'collector.gap',
        payload: { seconds: Math.round((now.getTime() - session.last_sample_at.getTime()) / 1000) },
        sourceId: 'chosview.collector',
        dedupeKey: `gap:${session.id}:${session.last_sample_at.toISOString()}`,
      });
    }
    const metaMissing = (!session.title && status.title) || (!session.category_id && status.categoryId);
    if (categoryChanged || titleChanged || metaMissing) {
      await updateSessionMeta(this.sql, session.id, {
        title: status.title,
        categoryId: status.categoryId,
        categoryName: status.categoryName,
      });
    }
  }

  private async recentValues(channelId: string, sessionId: string): Promise<number[]> {
    const cached = this.recent.get(channelId);
    if (cached && cached.session === sessionId) return cached.values;
    const values = (await lastSamples(this.sql, channelId, STALE_REPEAT_THRESHOLD))
      .filter((s) => s.session_id === sessionId)
      .map((s) => s.viewer_count);
    this.recent.set(channelId, { session: sessionId, values });
    return values;
  }

  private async maybeProvisional(sessionId: string): Promise<void> {
    if (!this.lastProvisional.has(sessionId)) {
      this.lastProvisional.set(sessionId, Date.now());
      return;
    }
    const every = (await this.cachedSettings())['analysis.live_interval_minutes'] * 60_000;
    if (Date.now() - this.lastProvisional.get(sessionId)! < every) return;
    this.lastProvisional.set(sessionId, Date.now());
    await enqueueTask(
      this.sql,
      'analyze_session',
      { sessionId, provisional: true },
      { priority: 30, dedupeKey: `analyze:${sessionId}:provisional` },
    );
  }

  private async onlineEvent(
    job: ClaimedJob,
    sessionId: string,
    status: LiveStatus,
    sourceId: string,
  ): Promise<void> {
    await insertEvent(this.sql, {
      channelId: job.channel_id,
      sessionId,
      occurredAt: status.startedAt ? new Date(status.startedAt) : new Date(),
      type: 'stream.online',
      payload: { title: status.title, category: status.categoryName },
      sourceId,
      dedupeKey: `online:${sessionId}`,
    });
    const watch = await getWatchEntry(this.sql, job.channel_id);
    if (watch?.notify_live) {
      const ch = await getChannelById(this.sql, job.channel_id);
      await createAlert(this.sql, {
        channelId: job.channel_id,
        type: 'stream.online',
        severity: 'info',
        title: `${ch?.display_name ?? job.login} está en directo`,
        body: [status.categoryName, status.title].filter(Boolean).join(' — ') || 'Retransmisión iniciada',
        ref: { session_id: sessionId },
        dedupeKey: `online:${sessionId}`,
      });
    }
    log.info('session opened', { platform: this.platform, channel: job.login, sessionId });
  }

  private async endSession(job: ClaimedJob, sessionId: string, now: Date, reason: string): Promise<void> {
    // Exact aggregates once per session (the hot path updates them incrementally).
    await refreshSessionAggregates(this.sql, sessionId);
    const closed = await closeSession(this.sql, sessionId, now, reason);
    if (!closed) return;
    this.lastProvisional.delete(sessionId);
    this.recent.delete(job.channel_id);
    await insertEvent(this.sql, {
      channelId: job.channel_id,
      sessionId,
      occurredAt: closed.ended_at ?? now,
      type: 'stream.offline',
      payload: { reason },
      sourceId: 'chosview.collector',
      dedupeKey: `offline:${sessionId}`,
    });
    await enqueueTask(
      this.sql,
      'analyze_session',
      { sessionId, provisional: false },
      { priority: 70, dedupeKey: `analyze:${sessionId}:final` },
    );
    const watch = await getWatchEntry(this.sql, job.channel_id);
    if (watch?.notify_live) {
      await createAlert(this.sql, {
        channelId: job.channel_id,
        type: 'stream.offline',
        severity: 'info',
        title: `${job.login} terminó la retransmisión`,
        body: `Sesión finalizada (${reason}). ${closed.sample_count} muestras recopiladas; pico ${closed.peak_viewers ?? '—'}.`,
        ref: { session_id: sessionId },
        dedupeKey: `offline:${sessionId}`,
      });
    }
    // Crypto-shred the session's chat salt: its hashes can no longer be linked to anyone.
    await deleteChatSalt(this.sql, sessionId);
    this.onSessionEnd(job.channel_id, sessionId, this.platform, job.login);
    log.info('session closed', { platform: this.platform, channel: job.login, sessionId, reason });
  }
}
