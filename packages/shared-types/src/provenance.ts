/**
 * Every value ChosView shows is tagged with how it was obtained. The UI must
 * render these labels; never present a derived value as an official one.
 */
export type DataKind =
  /** Returned verbatim by an official platform API. */
  | 'official'
  /** Computed by ChosView from official samples it collected. */
  | 'calculated'
  /** Modelled approximation (e.g. watch hours from sparse samples). */
  | 'estimated'
  /** Produced by a clearly labelled simulated adapter (tests / demo mode only). */
  | 'simulated'
  /** The platform does not expose it or our credentials do not allow it. */
  | 'unavailable';

export interface Provenance {
  kind: DataKind;
  /** data_sources.id, e.g. "twitch.helix.streams" */
  sourceId: string;
  fetchedAt: string; // ISO-8601 UTC
  latencyMs?: number;
  note?: string;
}

export interface Tagged<T> {
  value: T | null;
  provenance: Provenance;
}

export function unavailable<T>(sourceId: string, note: string): Tagged<T> {
  return {
    value: null,
    provenance: { kind: 'unavailable', sourceId, fetchedAt: new Date().toISOString(), note },
  };
}
