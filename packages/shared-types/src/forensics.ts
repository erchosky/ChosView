import { z } from 'zod';

export const CLASSIFICATIONS = ['insufficient_data', 'expected', 'mild', 'moderate', 'significant'] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export const CLASSIFICATION_LABELS: Record<Classification, { es: string; en: string }> = {
  insufficient_data: { es: 'Datos insuficientes', en: 'Insufficient data' },
  expected: { es: 'Comportamiento esperado', en: 'Expected behaviour' },
  mild: { es: 'Anomalías leves', en: 'Mild anomalies' },
  moderate: { es: 'Anomalías moderadas', en: 'Moderate anomalies' },
  significant: { es: 'Anomalías significativas', en: 'Significant anomalies' },
};

/** observation = measured fact; inference = statistical conclusion; hypothesis = possible cause */
export type EvidenceKind = 'observation' | 'inference' | 'hypothesis';

export const AnalyzeSampleSchema = z.object({
  t: z.string(), // ISO UTC
  viewers: z.number().int().nonnegative(),
  stale: z.boolean().default(false),
});
export type AnalyzeSample = z.infer<typeof AnalyzeSampleSchema>;

export const AnalyzeChatSchema = z.object({
  t: z.string(),
  bucket_seconds: z.number().int().positive(),
  messages: z.number().int().nonnegative(),
  unique_chatters: z.number().int().nonnegative(),
  repeated_messages: z.number().int().nonnegative().default(0),
  avg_similarity: z.number().nullable().default(null),
});

export const AnalyzeEventSchema = z.object({
  t: z.string(),
  type: z.string(),
  data: z.record(z.string(), z.unknown()).default({}),
});

export const SessionSummarySchema = z.object({
  session_id: z.string(),
  started_at: z.string(),
  duration_minutes: z.number(),
  avg_viewers: z.number(),
  peak_viewers: z.number(),
  median_viewers: z.number(),
  rel_volatility: z.number().nullable(),
  msgs_per_viewer: z.number().nullable(),
});

export const AnalyzeRequestSchema = z.object({
  channel_id: z.string(),
  platform: z.enum(['twitch', 'kick']),
  session_id: z.string().nullable(),
  interval_seconds: z.number().int().positive(),
  samples: z.array(AnalyzeSampleSchema),
  chat: z.array(AnalyzeChatSchema).default([]),
  events: z.array(AnalyzeEventSchema).default([]),
  history: z.array(SessionSummarySchema).default([]),
  chat_available: z.boolean().default(false),
});
export type AnalyzeRequest = z.infer<typeof AnalyzeRequestSchema>;

export interface Finding {
  detector: string;
  kind: EvidenceKind;
  window_start: string;
  window_end: string;
  severity: number; // 0..1
  weight: number;
  confidence: number; // 0..1
  title: string;
  explanation: string;
  alternative_explanations: string[];
  evidence: Record<string, unknown>;
  validated: boolean;
}

export interface AnalyzeResponse {
  algorithm_version: string;
  engine_version: string;
  input_hash: string;
  score: number | null;
  confidence: number;
  classification: Classification;
  coverage: number;
  sample_count: number;
  expected_samples: number;
  history_sessions: number;
  stale_fraction: number;
  factors: { detector: string; contribution: number; validated: boolean }[];
  findings: Finding[];
  legitimate_explanations: string[];
  limitations: string[];
  summary_stats: Record<string, number | null>;
  baseline: Record<string, number | null> | null;
}
