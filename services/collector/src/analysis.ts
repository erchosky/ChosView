import { ForensicEngineClient } from '@chosview/shared-types';
import {
  type Sql,
  buildAnalyzeRequest,
  createAlert,
  getChannelById,
  getSettings,
  getWatchEntry,
  registerAlgorithmVersion,
  storeAnalysis,
  storeBaseline,
} from '@chosview/database';
import { log } from './log.ts';

/** Shared engine client plus registration of algorithm versions (FK target for runs and evidence). */
export class EngineClient extends ForensicEngineClient {
  private registered = new Set<string>();

  async ensureRegistered(sql: Sql, version: string): Promise<void> {
    if (this.registered.has(version)) return;
    const meta = await this.algorithm();
    await registerAlgorithmVersion(sql, {
      id: meta.algorithm_version,
      engineVersion: meta.engine_version,
      status: 'active',
      description: 'ChosView Forensic Engine — explainable detectors (see docs/forensic-methodology.md)',
      parameters: meta.parameters,
    });
    this.registered.add(meta.algorithm_version);
  }
}

export async function runSessionAnalysis(
  sql: Sql,
  engine: EngineClient,
  sessionId: string,
  provisional: boolean,
): Promise<void> {
  const built = await buildAnalyzeRequest(sql, sessionId);
  if (!built) {
    log.warn('analysis skipped: session not found', { sessionId });
    return;
  }
  const { req, platform, channelId, sources } = built;
  if (req.samples.length < 2) return;
  const result = await engine.analyze(req);
  await engine.ensureRegistered(sql, result.algorithm_version);
  const first = req.samples[0]!.t;
  const last = req.samples[req.samples.length - 1]!.t;
  const { run, anomalies } = await storeAnalysis(sql, {
    channelId,
    platform,
    sessionId,
    provisional,
    result,
    dataSourceIds: sources.length ? sources : ['chosview.collector'],
    sampleRange: { from: first, to: last, count: req.samples.length },
  });
  log.info('analysis stored', {
    sessionId,
    provisional,
    score: result.score,
    classification: result.classification,
    anomalies: anomalies.length,
  });
  if (provisional) return;
  if (result.baseline)
    await storeBaseline(sql, channelId, result.algorithm_version, result.history_sessions, result.baseline);
  const settings = await getSettings(sql);
  const watch = await getWatchEntry(sql, channelId);
  if (
    result.classification === 'significant' &&
    result.confidence >= settings['alerts.significant_min_confidence'] &&
    watch?.notify_anomaly
  ) {
    const ch = await getChannelById(sql, channelId);
    await createAlert(sql, {
      channelId,
      type: 'anomaly.significant',
      severity: 'warning',
      title: `Significant audience anomalies — ${ch?.display_name ?? channelId}`,
      body: `Audience Anomaly Score ${result.score?.toFixed(0)} (confidence ${(result.confidence * 100).toFixed(0)}%). This indicates statistical deviation, not proof of artificial viewers.`,
      ref: { run_id: run.id, session_id: sessionId },
      dedupeKey: `anomaly:${sessionId}:${result.algorithm_version}`,
    });
  }
}
