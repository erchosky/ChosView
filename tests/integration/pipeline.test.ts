import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AnalyzeResponse, LiveStatus } from '@chosview/shared-types';
import {
  type Sql,
  addToWatchlist,
  getOrCreateChatSalt,
  claimTask,
  createSql,
  ensureMonitoringJob,
  insertSample,
  listAlerts,
  openSession,
  storeAnalysis,
  upsertChannel,
  verifyLedger,
  registerAlgorithmVersion,
} from '@chosview/database';
import type { CapabilityReport, PlatformAdapter, Timed } from '@chosview/platform-adapters';
import { PlatformPoller } from '../../services/collector/src/poller.ts';
import { EngineClient, runSessionAnalysis } from '../../services/collector/src/analysis.ts';
import { profile } from './helpers.ts';

let sql: Sql;
const url =
  process.env.TEST_DATABASE_URL ?? 'postgres://chosview:chosview_dev_only@localhost:5432/chosview_test';
beforeAll(() => {
  sql = createSql(url, { max: 4 });
});
afterAll(async () => {
  await sql.end();
});

/** Scripted adapter: returns the next queued live status on each poll. */
class ScriptedAdapter implements PlatformAdapter {
  readonly platform = 'twitch' as const;
  readonly simulated = true;
  readonly liveBatchSize = 100;
  queue: (LiveStatus | null)[] = [];
  now = Date.UTC(2026, 5, 1, 18, 0);
  isConfigured() {
    return true;
  }
  capabilities(): CapabilityReport {
    return { platform: 'twitch', configured: true, simulated: true, features: {} };
  }
  async search() {
    return [];
  }
  async getChannelsByLogin() {
    return [];
  }
  async getChannelsById() {
    return [];
  }
  async getLiveStatus(ids: string[]): Promise<Timed<Map<string, LiveStatus>>> {
    const next = this.queue.shift() ?? null;
    this.now += 60_000;
    const m = new Map<string, LiveStatus>();
    if (next) m.set(ids[0]!, next);
    return { value: m, sourceId: 'twitch.helix.streams', fetchedAt: new Date(this.now), latencyMs: 5 };
  }
  async getTopLive() {
    return [];
  }
  async getPastBroadcasts() {
    return null;
  }
  async getFollowerCount() {
    return null;
  }
}

const live = (viewers: number, category = 'c1'): LiveStatus => ({
  platform: 'twitch',
  platformChannelId: '',
  isLive: true,
  streamKey: 'stream-A',
  viewerCount: viewers,
  startedAt: '2026-06-01T18:00:00Z',
  title: 'T',
  categoryId: category,
  categoryName: category,
  language: 'es',
  thumbnailUrl: null,
});

describe('collector poller lifecycle', () => {
  it('opens a session, records samples and events, flags repeats, confirms offline twice, queues analysis and alerts', async () => {
    const ch = await upsertChannel(sql, profile({ platformChannelId: '777001', login: 'pollertest' }));
    await ensureMonitoringJob(sql, ch.id, { requestedBy: 'admin' });
    await addToWatchlist(sql, ch.id);
    await sql`UPDATE monitoring_jobs SET status = 'paused' WHERE channel_id <> ${ch.id}`;
    const adapter = new ScriptedAdapter();
    adapter.queue = [live(100), live(150), live(150), live(150), live(150), live(160, 'c2'), null, null];
    const ended: string[] = [];
    const poller = new PlatformPoller(sql, adapter, 'test-worker', (id) => ended.push(id));
    const ticks = adapter.queue.length + 2;
    for (let i = 0; i < ticks; i++) {
      await sql`UPDATE monitoring_jobs SET next_run_at = now() - interval '1 second' WHERE channel_id = ${ch.id}`;
      await poller.tick();
      if (i === 1) {
        const [s] = await sql<
          { id: string }[]
        >`SELECT id FROM stream_sessions WHERE channel_id = ${ch.id} AND status = 'live'`;
        await getOrCreateChatSalt(sql, s!.id, ch.id);
      }
    }
    expect(await sql`SELECT 1 FROM chat_session_salts WHERE channel_id = ${ch.id}`).toHaveLength(0);
    expect(poller.stats.lastError).toBeNull();
    const sessions = await sql<
      { status: string; sample_count: number; peak_viewers: number; end_detected_by: string }[]
    >`SELECT * FROM stream_sessions WHERE channel_id = ${ch.id}`;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      status: 'ended',
      sample_count: 6,
      peak_viewers: 160,
      end_detected_by: 'absent_from_api',
    });
    const stale = await sql<
      { viewer_count: number; is_stale: boolean }[]
    >`SELECT viewer_count, is_stale FROM audience_samples WHERE channel_id = ${ch.id} ORDER BY sampled_at`;
    expect(stale.map((s) => s.is_stale)).toEqual([false, false, false, false, true, false]);
    const events = (
      await sql<
        { type: string }[]
      >`SELECT type FROM platform_events WHERE channel_id = ${ch.id} ORDER BY occurred_at`
    ).map((e) => e.type);
    expect(events).toEqual(expect.arrayContaining(['stream.online', 'category_change', 'stream.offline']));
    const task = await claimTask(sql, 'w', ['analyze_session']);
    expect(task?.payload).toMatchObject({ provisional: false });
    const alerts = await listAlerts(sql, { limit: 10, unacknowledgedOnly: true });
    expect(alerts.map((a) => a.type)).toEqual(expect.arrayContaining(['stream.online', 'stream.offline']));
    expect(ended).toEqual([ch.id]);
  });
});

describe('evidence ledger', () => {
  const fakeResult = (version: string, n: number): AnalyzeResponse => ({
    algorithm_version: version,
    engine_version: 'test',
    input_hash: 'f'.repeat(64),
    score: 70,
    confidence: 0.8,
    classification: 'significant',
    coverage: 1,
    sample_count: 100,
    expected_samples: 100,
    history_sessions: 0,
    stale_fraction: 0,
    factors: [],
    findings: Array.from({ length: n }, (_, i) => ({
      detector: 'robust_jumps',
      kind: 'inference' as const,
      window_start: `2026-01-01T10:0${i}:00Z`,
      window_end: `2026-01-01T10:0${i}:30Z`,
      severity: 0.731234,
      weight: 0.45,
      confidence: 0.8,
      title: `Hallazgo ${i}`,
      explanation: 'x',
      alternative_explanations: ['raid'],
      evidence: { z: 9.5 },
      validated: true,
    })),
    legitimate_explanations: [],
    limitations: [],
    summary_stats: {},
    baseline: null,
  });

  it('chains entries, blocks updates and detects tampering', async () => {
    await registerAlgorithmVersion(sql, {
      id: 'test-algo',
      engineVersion: 't',
      status: 'experimental',
      description: 'test',
      parameters: {},
    });
    const ch = await upsertChannel(sql, profile({ login: 'ledgertest' }));
    const { session } = await openSession(sql, {
      channelId: ch.id,
      key: 'L',
      startedAt: new Date('2026-01-01T10:00:00Z'),
      title: null,
      categoryId: null,
      categoryName: null,
      language: null,
    });
    const store = (n: number) =>
      storeAnalysis(sql, {
        channelId: ch.id,
        platform: 'twitch',
        sessionId: session.id,
        provisional: false,
        result: fakeResult('test-algo', n),
        dataSourceIds: ['twitch.helix.streams'],
        sampleRange: { from: 'a', to: 'b', count: 100 },
      });
    await store(3);
    await store(2);
    const ok = await verifyLedger(sql, ch.id);
    expect(ok).toMatchObject({ valid: true, entries: 5 });

    await expect(sql`UPDATE anomalies SET severity = 0.1 WHERE channel_id = ${ch.id}`).rejects.toThrow(
      /append-only/,
    );
    await expect(sql`DELETE FROM anomalies WHERE channel_id = ${ch.id}`).rejects.toThrow(/append-only/);

    // Simulate an attacker with superuser rights bypassing triggers.
    await sql.begin(async (tx) => {
      await tx`SET LOCAL session_replication_role = replica`;
      await tx`UPDATE anomalies SET explanation = 'edited' WHERE channel_id = ${ch.id} AND chain_index = 2`;
    });
    const broken = await verifyLedger(sql, ch.id);
    expect(broken).toMatchObject({
      valid: false,
      firstBrokenIndex: '2',
      reason: expect.stringContaining('modified'),
    });
  });

  it('does not write provisional analyses to the ledger', async () => {
    const ch = await upsertChannel(sql, profile({ login: 'provisionaltest' }));
    const r = await storeAnalysis(sql, {
      channelId: ch.id,
      platform: 'twitch',
      sessionId: null,
      provisional: true,
      result: fakeResult('test-algo', 2),
      dataSourceIds: ['x'],
      sampleRange: { from: 'a', to: 'b', count: 1 },
    });
    expect(r.anomalies).toEqual([]);
  });
});

const engineUrl = process.env.FORENSIC_ENGINE_URL ?? 'http://localhost:8000';
const engineUp = await fetch(`${engineUrl}/health`)
  .then((r) => r.ok)
  .catch(() => false);

describe.skipIf(!engineUp)('end-to-end analysis with the real forensic engine', () => {
  it('analyses an artificial staircase session and stores verifiable evidence', async () => {
    const ch = await upsertChannel(sql, profile({ login: 'stairs' }));
    await ensureMonitoringJob(sql, ch.id, { requestedBy: 'admin' });
    const start = Date.UTC(2026, 2, 1, 18, 0);
    const { session } = await openSession(sql, {
      channelId: ch.id,
      key: 'S',
      startedAt: new Date(start),
      title: null,
      categoryId: null,
      categoryName: null,
      language: null,
    });
    let level = 900;
    for (let m = 0; m < 240; m++) {
      if (m > 0 && m % 30 === 0) level += 450;
      const noise = Math.round(Math.sin(m * 1.7) * 9 + Math.cos(m * 0.37) * 6);
      await insertSample(sql, {
        channelId: ch.id,
        sessionId: session.id,
        sampledAt: new Date(start + m * 60_000),
        viewerCount: level + noise,
        sourceId: 'twitch.helix.streams',
        latencyMs: 10,
        isStale: false,
        staleReason: null,
        categoryId: null,
      });
    }
    await sql`UPDATE stream_sessions SET status = 'ended', ended_at = ${new Date(start + 240 * 60_000)} WHERE id = ${session.id}`;
    await runSessionAnalysis(
      sql,
      new EngineClient(engineUrl, process.env.FORENSIC_ENGINE_TOKEN ?? ''),
      session.id,
      false,
    );
    const [run] = await sql<
      { classification: string; score: number }[]
    >`SELECT classification, score FROM analysis_runs WHERE session_id = ${session.id}`;
    expect(['moderate', 'significant']).toContain(run!.classification);
    const detectors = (
      await sql<{ detector: string }[]>`SELECT detector FROM anomalies WHERE session_id = ${session.id}`
    ).map((d) => d.detector);
    expect(detectors).toContain('step_pattern');
    expect((await verifyLedger(sql, ch.id)).valid).toBe(true);
  });
});
