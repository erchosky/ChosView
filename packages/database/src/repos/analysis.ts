import { randomUUID } from 'node:crypto';
import type { AnalyzeResponse, Classification, EvidenceKind, Platform } from '@chosview/shared-types';
import { isUuid } from './channels.ts';
import type { AnySql, Sql } from '../client.ts';
import { GENESIS_HASH, chainHash } from '../integrity.ts';

export interface AnalysisRunRow {
  id: string;
  channel_id: string;
  session_id: string | null;
  algorithm_version: string;
  provisional: boolean;
  created_at: Date;
  input_hash: string;
  sample_count: number;
  coverage: number;
  score: number | null;
  confidence: number;
  classification: Classification;
  result: AnalyzeResponse;
}

export interface AnomalyRow {
  id: string;
  run_id: string;
  channel_id: string;
  session_id: string | null;
  platform_id: Platform;
  recorded_at: Date;
  window_start: Date;
  window_end: Date;
  detector: string;
  evidence_kind: EvidenceKind;
  severity: number;
  confidence: number;
  title: string;
  explanation: string;
  alternative_explanations: string[];
  evidence: Record<string, unknown>;
  data_source_ids: string[];
  sample_range: { from: string; to: string; count: number };
  algorithm_version: string;
  chain_index: string;
  ledger_version: 1 | 2;
  input_hash: string | null;
  prev_hash: string;
  content_hash: string;
}

/** Ledger format written by this version. v1 entries remain verifiable. */
export const LEDGER_VERSION = 2;

const r4 = (x: number): number => Math.round(x * 10000) / 10000;

export async function registerAlgorithmVersion(
  sql: AnySql,
  v: {
    id: string;
    engineVersion: string;
    status: 'active' | 'experimental' | 'retired';
    description: string;
    parameters: Record<string, unknown>;
    validationReport?: unknown;
  },
): Promise<void> {
  await sql`INSERT INTO algorithm_versions (id, engine_version, status, description, parameters, validation_report)
            VALUES (${v.id}, ${v.engineVersion}, ${v.status}, ${v.description}, ${sql.json(v.parameters as never)},
                    ${v.validationReport ? sql.json(v.validationReport as never) : null})
            ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status,
              validation_report = COALESCE(EXCLUDED.validation_report, algorithm_versions.validation_report)`;
}

/**
 * The record that is hashed. Field set and formatting are part of the integrity contract.
 * v1: the finding itself. v2: also `input_hash`, the SHA-256 of the exact engine input (samples,
 * chat, events, baseline), binding each piece of evidence to the data that produced it.
 */
export function ledgerRecord(a: Omit<AnomalyRow, 'prev_hash' | 'content_hash'>): Record<string, unknown> {
  const version = a.ledger_version ?? 1;
  const record: Record<string, unknown> = {
    v: version,
    id: a.id,
    run_id: a.run_id,
    channel_id: a.channel_id,
    session_id: a.session_id,
    platform_id: a.platform_id,
    recorded_at: new Date(a.recorded_at).toISOString(),
    window_start: new Date(a.window_start).toISOString(),
    window_end: new Date(a.window_end).toISOString(),
    detector: a.detector,
    evidence_kind: a.evidence_kind,
    severity: r4(a.severity),
    confidence: r4(a.confidence),
    title: a.title,
    explanation: a.explanation,
    alternative_explanations: a.alternative_explanations,
    evidence: a.evidence,
    data_source_ids: [...a.data_source_ids].sort(),
    sample_range: a.sample_range,
    algorithm_version: a.algorithm_version,
    chain_index: String(a.chain_index),
  };
  if (version >= 2) record.input_hash = a.input_hash;
  return record;
}

/**
 * Stores an analysis run and appends its findings to the channel's hash-chained evidence ledger
 * in one transaction. A per-channel advisory lock keeps chain_index gap-free under concurrency.
 */
export async function storeAnalysis(
  sql: Sql,
  input: {
    channelId: string;
    platform: Platform;
    sessionId: string | null;
    provisional: boolean;
    result: AnalyzeResponse;
    dataSourceIds: string[];
    sampleRange: { from: string; to: string; count: number };
  },
): Promise<{ run: AnalysisRunRow; anomalies: AnomalyRow[] }> {
  return sql.begin(async (tx) => {
    const r = input.result;
    const [run] = await tx<AnalysisRunRow[]>`
      INSERT INTO analysis_runs (channel_id, session_id, algorithm_version, provisional, input_hash, sample_count, coverage, score, confidence, classification, result)
      VALUES (${input.channelId}, ${input.sessionId}, ${r.algorithm_version}, ${input.provisional}, ${r.input_hash}, ${r.sample_count},
              ${r.coverage}, ${r.score}, ${r.confidence}, ${r.classification}, ${tx.json(r as never)})
      RETURNING *`;
    const anomalies: AnomalyRow[] = [];
    // Provisional (mid-stream) runs are not written to the ledger: only final analyses become evidence.
    const findings = input.provisional ? [] : r.findings.filter((f) => f.severity > 0);
    if (findings.length) {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${'ledger:' + input.channelId}))`;
      const [last] = await tx<{ chain_index: string; content_hash: string }[]>`
        SELECT chain_index, content_hash FROM anomalies WHERE channel_id = ${input.channelId} ORDER BY chain_index DESC LIMIT 1`;
      let index = last ? BigInt(last.chain_index) : -1n;
      let prev = last?.content_hash ?? GENESIS_HASH;
      const recordedAt = new Date();
      for (const f of findings) {
        index += 1n;
        const base = {
          id: randomUUID(),
          run_id: run!.id,
          channel_id: input.channelId,
          session_id: input.sessionId,
          platform_id: input.platform,
          recorded_at: recordedAt,
          window_start: new Date(f.window_start),
          window_end: new Date(f.window_end),
          detector: f.detector,
          evidence_kind: f.kind,
          severity: r4(f.severity),
          confidence: r4(f.confidence),
          title: f.title,
          explanation: f.explanation,
          alternative_explanations: f.alternative_explanations,
          evidence: { ...f.evidence, validated: f.validated, weight: f.weight },
          data_source_ids: [...input.dataSourceIds].sort(),
          sample_range: input.sampleRange,
          algorithm_version: r.algorithm_version,
          chain_index: index.toString(),
          ledger_version: LEDGER_VERSION as 1 | 2,
          input_hash: r.input_hash,
        };
        const hash = chainHash(prev, ledgerRecord(base));
        const [row] = await tx<AnomalyRow[]>`
          INSERT INTO anomalies (id, run_id, channel_id, session_id, platform_id, recorded_at, window_start, window_end, detector,
            evidence_kind, severity, confidence, title, explanation, alternative_explanations, evidence, data_source_ids, sample_range,
            algorithm_version, chain_index, ledger_version, input_hash, prev_hash, content_hash)
          VALUES (${base.id}, ${base.run_id}, ${base.channel_id}, ${base.session_id}, ${base.platform_id}, ${base.recorded_at},
            ${base.window_start}, ${base.window_end}, ${base.detector}, ${base.evidence_kind}, ${base.severity}, ${base.confidence},
            ${base.title}, ${base.explanation}, ${tx.json(base.alternative_explanations as never)}, ${tx.json(base.evidence as never)},
            ${base.data_source_ids}, ${tx.json(base.sample_range as never)}, ${base.algorithm_version}, ${base.chain_index}, ${base.ledger_version}, ${base.input_hash}, ${prev}, ${hash})
          RETURNING *`;
        anomalies.push(row!);
        prev = hash;
      }
    }
    return { run: run!, anomalies };
  }) as Promise<{ run: AnalysisRunRow; anomalies: AnomalyRow[] }>;
}

export interface ChainVerification {
  channelId: string;
  entries: number;
  valid: boolean;
  firstBrokenIndex: string | null;
  reason: string | null;
  headHash: string | null;
}

/** Recomputes every hash of a channel's ledger. Detects edited rows, reordering and deletions. */
export async function verifyLedger(sql: AnySql, channelId: string): Promise<ChainVerification> {
  const rows = await sql<(AnomalyRow & { run_input_hash: string | null })[]>`
    SELECT a.*, r.input_hash AS run_input_hash FROM anomalies a LEFT JOIN analysis_runs r ON r.id = a.run_id
    WHERE a.channel_id = ${channelId} ORDER BY a.chain_index`;
  let prev = GENESIS_HASH;
  let expectedIndex = 0n;
  for (const row of rows) {
    if (BigInt(row.chain_index) !== expectedIndex)
      return {
        channelId,
        entries: rows.length,
        valid: false,
        firstBrokenIndex: row.chain_index,
        reason: 'gap in chain_index (deleted entry?)',
        headHash: null,
      };
    if (row.prev_hash !== prev)
      return {
        channelId,
        entries: rows.length,
        valid: false,
        firstBrokenIndex: row.chain_index,
        reason: 'prev_hash does not link to previous entry',
        headHash: null,
      };
    const { run_input_hash: runInput, ...entry } = row;
    const recomputed = chainHash(prev, ledgerRecord(entry));
    if (recomputed !== row.content_hash)
      return {
        channelId,
        entries: rows.length,
        valid: false,
        firstBrokenIndex: row.chain_index,
        reason: 'content hash mismatch (entry modified)',
        headHash: null,
      };
    if (row.ledger_version >= 2 && runInput !== row.input_hash)
      return {
        channelId,
        entries: rows.length,
        valid: false,
        firstBrokenIndex: row.chain_index,
        reason: 'analysis run input no longer matches the evidence (run modified)',
        headHash: null,
      };
    prev = row.content_hash;
    expectedIndex += 1n;
  }
  return {
    channelId,
    entries: rows.length,
    valid: true,
    firstBrokenIndex: null,
    reason: null,
    headHash: rows.length ? prev : null,
  };
}

export async function latestRuns(sql: AnySql, channelId: string, limit = 20): Promise<AnalysisRunRow[]> {
  return sql<
    AnalysisRunRow[]
  >`SELECT * FROM analysis_runs WHERE channel_id = ${channelId} ORDER BY created_at DESC LIMIT ${limit}`;
}

export async function getRun(sql: AnySql, runId: string): Promise<AnalysisRunRow | null> {
  if (!isUuid(runId)) return null;
  const [r] = await sql<AnalysisRunRow[]>`SELECT * FROM analysis_runs WHERE id = ${runId}`;
  return r ?? null;
}

export async function latestRunForSession(sql: AnySql, sessionId: string): Promise<AnalysisRunRow | null> {
  const [r] = await sql<
    AnalysisRunRow[]
  >`SELECT * FROM analysis_runs WHERE session_id = ${sessionId} ORDER BY provisional ASC, created_at DESC LIMIT 1`;
  return r ?? null;
}

export async function anomaliesForChannel(
  sql: AnySql,
  channelId: string,
  limit = 200,
): Promise<AnomalyRow[]> {
  return sql<
    AnomalyRow[]
  >`SELECT * FROM anomalies WHERE channel_id = ${channelId} ORDER BY chain_index DESC LIMIT ${limit}`;
}

export async function anomaliesForRun(sql: AnySql, runId: string): Promise<AnomalyRow[]> {
  return sql<AnomalyRow[]>`SELECT * FROM anomalies WHERE run_id = ${runId} ORDER BY window_start`;
}

export async function storeBaseline(
  sql: AnySql,
  channelId: string,
  algorithmVersion: string,
  sessionCount: number,
  stats: Record<string, unknown>,
): Promise<void> {
  await sql`INSERT INTO baselines (channel_id, algorithm_version, session_count, stats) VALUES (${channelId}, ${algorithmVersion}, ${sessionCount}, ${sql.json(stats as never)})`;
}

export async function latestBaseline(
  sql: AnySql,
  channelId: string,
): Promise<{
  computed_at: Date;
  session_count: number;
  stats: Record<string, unknown>;
  algorithm_version: string;
} | null> {
  const [b] = await sql<
    { computed_at: Date; session_count: number; stats: Record<string, unknown>; algorithm_version: string }[]
  >`
    SELECT computed_at, session_count, stats, algorithm_version FROM baselines WHERE channel_id = ${channelId} ORDER BY computed_at DESC LIMIT 1`;
  return b ?? null;
}

export async function listAlgorithmVersions(sql: AnySql): Promise<
  {
    id: string;
    engine_version: string;
    status: string;
    description: string;
    parameters: unknown;
    validation_report: unknown;
    registered_at: Date;
  }[]
> {
  return sql`SELECT * FROM algorithm_versions ORDER BY registered_at DESC`;
}
