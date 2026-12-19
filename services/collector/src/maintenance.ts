import {
  type Sql,
  closeSession,
  enqueueTask,
  insertEvent,
  markAlertDelivered,
  purgeEndedChatSalts,
  refreshSessionAggregates,
  staleLiveSessions,
  undeliveredAlerts,
} from '@chosview/database';
import { log } from './log.ts';

/** Sessions of channels no longer monitored (or ended during collector downtime) close after 15 min of silence. */
export async function closeOrphanSessions(sql: Sql): Promise<number> {
  let closedCount = 0;
  for (const s of await staleLiveSessions(sql, 900)) {
    await refreshSessionAggregates(sql, s.id);
    const closed = await closeSession(sql, s.id, new Date(), 'no_samples_timeout');
    if (!closed) continue;
    closedCount++;
    await insertEvent(sql, {
      channelId: s.channel_id,
      sessionId: s.id,
      occurredAt: closed.ended_at ?? new Date(),
      type: 'stream.offline',
      payload: { reason: 'no_samples_timeout' },
      sourceId: 'chosview.collector',
      dedupeKey: `offline:${s.id}`,
    });
    await enqueueTask(
      sql,
      'analyze_session',
      { sessionId: s.id, provisional: false },
      { priority: 60, dedupeKey: `analyze:${s.id}:final` },
    );
  }
  // Crypto-shred chat salts of every ended session (also covers sessions closed by other paths).
  const shredded = await purgeEndedChatSalts(sql, 0);
  if (closedCount || shredded)
    log.info('orphan maintenance', { closed: closedCount, chatSaltsDeleted: shredded });
  return closedCount;
}

/** Operator-defined alert webhook (Discord/Slack compatible). Only HTTPS, no redirects. */
export async function deliverAlerts(sql: Sql, url: string): Promise<number> {
  if (!url || !/^https:\/\//.test(url)) return 0;
  let delivered = 0;
  for (const a of await undeliveredAlerts(sql)) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: `**${a.title}**\n${a.body}`,
        text: `${a.title}\n${a.body}`,
        chosview: { id: a.id, type: a.type, severity: a.severity, created_at: a.created_at },
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      await markAlertDelivered(sql, a.id);
      delivered++;
    }
  }
  return delivered;
}
