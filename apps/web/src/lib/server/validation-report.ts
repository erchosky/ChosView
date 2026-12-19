import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export interface ValidationReport {
  algorithm_version: string;
  disclaimer: string;
  runs_per_scenario: number;
  decision_rule: string;
  overall: Record<string, number>;
  robustness_40pct_missing: Record<string, number>;
  per_scenario: Record<
    string,
    { artificial: boolean; description: string; runs: number; flagged: number; rate: number }
  >;
  sensitivity: ({ threshold: number } & Record<string, number>)[];
  score_distribution: Record<string, number>;
}

/** Reads the committed validation report (research/validation). Returns null if not present. */
export async function loadValidationReport(version = 'cfe-1.0.0'): Promise<ValidationReport | null> {
  const name = `research/validation/report-${version}.json`;
  for (const base of [process.cwd(), path.join(process.cwd(), '..', '..'), '/app']) {
    try {
      return JSON.parse(await readFile(path.join(base, name), 'utf8')) as ValidationReport;
    } catch {
      /* try next */
    }
  }
  return null;
}
