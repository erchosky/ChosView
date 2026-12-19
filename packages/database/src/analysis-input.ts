import type { AnalyzeRequest, Platform } from '@chosview/shared-types';
import type { Sql } from './client.ts';
import { getChannelById } from './repos/channels.ts';
import { chatMetricsForSession, eventsForSession } from './repos/chat-events.ts';
import { getJobForChannel } from './repos/jobs.ts';
import { sessionSamples } from './repos/samples.ts';
import { getSession, sessionSummaries } from './repos/sessions.ts';

/** Builds the exact engine request for a session. Also used by the web app for reproducible reports. */
export async function buildAnalyzeRequest(
  sql: Sql,
  sessionId: string,
): Promise<{ req: AnalyzeRequest; platform: Platform; channelId: string; sources: string[] } | null> {
  const session = await getSession(sql, sessionId);
  if (!session) return null;
  const channel = await getChannelById(sql, session.channel_id);
  if (!channel) return null;
  const [samples, chat, events, history, job] = await Promise.all([
    sessionSamples(sql, sessionId),
    chatMetricsForSession(sql, sessionId),
    eventsForSession(sql, sessionId),
    sessionSummaries(sql, channel.id, sessionId, 30),
    getJobForChannel(sql, channel.id),
  ]);
  const sources = [...new Set([...samples.map((s) => s.source_id), ...chat.map((c) => c.source_id)])];
  const req: AnalyzeRequest = {
    channel_id: channel.id,
    platform: channel.platform_id,
    session_id: sessionId,
    interval_seconds: job?.live_interval_s ?? 60,
    samples: samples.map((s) => ({
      t: s.sampled_at.toISOString(),
      viewers: s.viewer_count,
      stale: s.is_stale,
    })),
    chat: chat.map((c) => ({
      t: c.bucket_start.toISOString(),
      bucket_seconds: c.bucket_seconds,
      messages: c.messages,
      unique_chatters: c.unique_chatters,
      repeated_messages: c.repeated_messages,
      avg_similarity: c.avg_similarity,
    })),
    events: events.map((e) => ({ t: e.occurred_at.toISOString(), type: e.type, data: e.payload })),
    history: history.map((h) => ({
      session_id: h.session_id,
      started_at: h.started_at.toISOString(),
      duration_minutes: h.duration_minutes,
      avg_viewers: h.avg_viewers,
      peak_viewers: h.peak_viewers,
      median_viewers: h.median_viewers,
      rel_volatility: h.rel_volatility,
      msgs_per_viewer: h.msgs_per_viewer,
    })),
    chat_available: chat.length > 0,
  };
  return { req, platform: channel.platform_id, channelId: channel.id, sources };
}
