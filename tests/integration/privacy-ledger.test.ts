import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AnalyzeResponse } from '@chosview/shared-types';
import {
  GENESIS_HASH,
  type Sql,
  chainHash,
  createSql,
  deleteChatSalt,
  getOrCreateChatSalt,
  ledgerRecord,
  liveChatSalt,
  openSession,
  closeSession,
  purgeEndedChatSalts,
  registerAlgorithmVersion,
  storeAnalysis,
  upsertChannel,
  verifyLedger,
} from '@chosview/database';
import { profile } from './helpers.ts';

let sql: Sql;
const url =
  process.env.TEST_DATABASE_URL ?? 'postgres://chosview:chosview_dev_only@localhost:5432/chosview_test';
beforeAll(async () => {
  sql = createSql(url, { max: 3 });
  await registerAlgorithmVersion(sql, {
    id: 'test-algo-v2',
    engineVersion: 't',
    status: 'experimental',
    description: 'test',
    parameters: {},
  });
});
afterAll(async () => {
  await sql.end();
});

const newSession = async (key: string) => {
  const ch = await upsertChannel(sql, profile());
  const { session } = await openSession(sql, {
    channelId: ch.id,
    key,
    startedAt: new Date('2026-03-01T10:00:00Z'),
    title: null,
    categoryId: null,
    categoryName: null,
    language: null,
  });
  return { ch, session };
};

describe('per-session chat salts', () => {
  it('creates one random salt per session, idempotently, and none for offline channels', async () => {
    const { ch, session } = await newSession('salt-a');
    const a = await getOrCreateChatSalt(sql, session.id, ch.id);
    const b = await getOrCreateChatSalt(sql, session.id, ch.id);
    expect(a.salt).toMatch(/^[0-9a-f]{64}$/);
    expect(b.salt).toBe(a.salt);
    expect((await liveChatSalt(sql, ch.id))?.salt).toBe(a.salt);
    const other = await newSession('salt-b');
    expect((await getOrCreateChatSalt(sql, other.session.id, other.ch.id)).salt).not.toBe(a.salt);
    await closeSession(sql, session.id, new Date(), 'test');
    expect(await liveChatSalt(sql, ch.id)).toBeNull();
  });

  it('crypto-shreds salts of ended sessions', async () => {
    const { ch, session } = await newSession('salt-c');
    await getOrCreateChatSalt(sql, session.id, ch.id);
    await closeSession(sql, session.id, new Date(Date.now() - 3600_000), 'test');
    await sql`UPDATE stream_sessions SET ended_at = now() - interval '2 hours' WHERE id = ${session.id}`;
    expect(await purgeEndedChatSalts(sql, 600)).toBeGreaterThanOrEqual(1);
    const left = await sql`SELECT 1 FROM chat_session_salts WHERE session_id = ${session.id}`;
    expect(left).toHaveLength(0);
    await deleteChatSalt(sql, session.id); // idempotent
  });
});

const result = (inputHash: string): AnalyzeResponse => ({
  algorithm_version: 'test-algo-v2',
  engine_version: 't',
  input_hash: inputHash,
  score: 70,
  confidence: 0.8,
  classification: 'significant',
  coverage: 1,
  sample_count: 10,
  expected_samples: 10,
  history_sessions: 0,
  stale_fraction: 0,
  factors: [],
  findings: [
    {
      detector: 'step_pattern',
      kind: 'inference',
      window_start: '2026-03-01T10:05:00Z',
      window_end: '2026-03-01T10:30:00Z',
      severity: 0.7,
      weight: 0.55,
      confidence: 0.8,
      title: 't',
      explanation: 'e',
      alternative_explanations: ['a'],
      evidence: {},
      validated: true,
    },
  ],
  legitimate_explanations: [],
  limitations: [],
  summary_stats: {},
  baseline: null,
});

describe('evidence ledger v2', () => {
  it('binds each entry to the engine input hash and verifies mixed v1/v2 chains', async () => {
    const { ch, session } = await newSession('ledger-v2');
    // A legacy v1 entry written the old way (no input_hash).
    const [run] = await sql<
      { id: string }[]
    >`INSERT INTO analysis_runs (channel_id, session_id, algorithm_version, input_hash, sample_count, coverage, score, confidence, classification, result)
      VALUES (${ch.id}, ${session.id}, 'test-algo-v2', ${'a'.repeat(64)}, 10, 1, 10, 0.5, 'expected', '{}') RETURNING id`;
    const v1 = {
      id: '11111111-1111-4111-8111-111111111111',
      run_id: run!.id,
      channel_id: ch.id,
      session_id: session.id,
      platform_id: 'twitch' as const,
      recorded_at: new Date('2026-03-01T12:00:00Z'),
      window_start: new Date('2026-03-01T10:00:00Z'),
      window_end: new Date('2026-03-01T10:10:00Z'),
      detector: 'robust_jumps',
      evidence_kind: 'inference' as const,
      severity: 0.5,
      confidence: 0.5,
      title: 'legacy',
      explanation: 'legacy',
      alternative_explanations: [],
      evidence: {},
      data_source_ids: ['twitch.helix.streams'],
      sample_range: { from: 'a', to: 'b', count: 1 },
      algorithm_version: 'test-algo-v2',
      chain_index: '0',
      ledger_version: 1 as const,
      input_hash: null,
    };
    const h1 = chainHash(GENESIS_HASH, ledgerRecord(v1));
    await sql`INSERT INTO anomalies (id, run_id, channel_id, session_id, platform_id, recorded_at, window_start, window_end, detector, evidence_kind,
      severity, confidence, title, explanation, alternative_explanations, evidence, data_source_ids, sample_range, algorithm_version, chain_index,
      ledger_version, input_hash, prev_hash, content_hash)
      VALUES (${v1.id}, ${v1.run_id}, ${v1.channel_id}, ${v1.session_id}, 'twitch', ${v1.recorded_at}, ${v1.window_start}, ${v1.window_end}, ${v1.detector},
      'inference', 0.5, 0.5, 'legacy', 'legacy', '[]', '{}', ${v1.data_source_ids}, ${sql.json(v1.sample_range)}, 'test-algo-v2', 0, 1, NULL, ${GENESIS_HASH}, ${h1})`;

    const { anomalies } = await storeAnalysis(sql, {
      channelId: ch.id,
      platform: 'twitch',
      sessionId: session.id,
      provisional: false,
      result: result('b'.repeat(64)),
      dataSourceIds: ['twitch.helix.streams'],
      sampleRange: { from: 'a', to: 'b', count: 10 },
    });
    expect(anomalies[0]).toMatchObject({
      ledger_version: 2,
      input_hash: 'b'.repeat(64),
      chain_index: '1',
      prev_hash: h1,
    });
    expect(await verifyLedger(sql, ch.id)).toMatchObject({ valid: true, entries: 2 });

    // Editing the analysis run (e.g. swapping its input) is now detected through the ledger.
    await sql`UPDATE analysis_runs SET input_hash = ${'c'.repeat(64)} WHERE id = ${anomalies[0]!.run_id}`;
    expect(await verifyLedger(sql, ch.id)).toMatchObject({
      valid: false,
      firstBrokenIndex: '1',
      reason: expect.stringContaining('run modified'),
    });
  });

  it('rejects v2 entries without an input hash at the database level', async () => {
    const { ch } = await newSession('ledger-check');
    await expect(sql`INSERT INTO anomalies (run_id, channel_id, platform_id, recorded_at, window_start, window_end, detector, evidence_kind, severity, confidence,
      title, explanation, data_source_ids, sample_range, algorithm_version, chain_index, ledger_version, prev_hash, content_hash)
      SELECT id, ${ch.id}, 'twitch', now(), now(), now(), 'x', 'inference', 0, 0, 't', 'e', '{}', '{}', 'test-algo-v2', 0, 2, 'p', 'h'
      FROM analysis_runs LIMIT 1`).rejects.toThrow(/anomalies_v2_requires_input_hash/);
  });
});
