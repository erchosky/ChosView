import 'server-only';
import { type AlgorithmMeta, type EngineHealth, ForensicEngineClient } from '@chosview/shared-types';
import { env } from './env';

const client = new ForensicEngineClient(env.engineUrl, env.engineToken);

export type { AlgorithmMeta };

export function engineHealth(): Promise<EngineHealth> {
  return client.health();
}

export async function engineAlgorithm(): Promise<AlgorithmMeta | null> {
  return client.algorithm().catch(() => null);
}
