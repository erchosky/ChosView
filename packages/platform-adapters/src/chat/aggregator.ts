import { createHmac } from 'node:crypto';

/**
 * Privacy-preserving chat aggregation.
 *
 * Inputs are reduced immediately to salted fingerprints: sender ids → HMAC(salt), message text →
 * HMAC(salt) content hash + a 16-value MinHash signature of character 3-grams (similarity without
 * text). Nothing identifying is persisted: only per-bucket counts leave this module.
 */

export const MINHASH_SIZE = 16;

export function hashSender(salt: string, platform: string, senderId: string): string {
  return createHmac('sha256', salt).update(`${platform}:${senderId}`).digest('hex').slice(0, 24);
}

export function normalizeMessage(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/(.)\1{3,}/g, '$1$1$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function fnv1a(str: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export interface MessageFingerprint {
  contentHash: string;
  shingles: number[];
}

export function fingerprint(salt: string, text: string): MessageFingerprint {
  const norm = normalizeMessage(text);
  const contentHash = createHmac('sha256', salt).update(norm).digest('hex').slice(0, 24);
  const grams: string[] = [];
  const padded = ` ${norm} `;
  for (let i = 0; i + 3 <= padded.length; i++) grams.push(padded.slice(i, i + 3));
  if (!grams.length) grams.push(padded);
  const saltSeed = fnv1a(salt, 7);
  const sig: number[] = [];
  for (let k = 0; k < MINHASH_SIZE; k++) {
    let min = 0xffffffff;
    const seed = (saltSeed + k * 0x9e3779b1) >>> 0;
    for (const g of grams) {
      const h = fnv1a(g, seed);
      if (h < min) min = h;
    }
    // Stored in Postgres integer[]: map to signed 32-bit range.
    sig.push(min | 0);
  }
  return { contentHash, shingles: sig };
}

export function minhashSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let eq = 0;
  for (let i = 0; i < n; i++) if (a[i] === b[i]) eq++;
  return eq / n;
}

export interface ChatInput {
  channelKey: string;
  senderHash: string;
  contentHash: string;
  shingles: number[];
  sentAt: Date;
  emoteOnly: boolean;
}

export interface ChatBucket {
  channelKey: string;
  bucketStart: Date;
  bucketSeconds: number;
  messages: number;
  uniqueChatters: number;
  newChatters: number;
  repeatedMessages: number;
  avgSimilarity: number | null;
  emoteOnly: number;
}

interface OpenBucket {
  messages: number;
  senders: Set<string>;
  newChatters: number;
  repeated: number;
  simSum: number;
  simN: number;
  emoteOnly: number;
}

interface ChannelState {
  buckets: Map<number, OpenBucket>;
  ended: boolean;
  sessionSenders: Set<string>;
  recentHashes: Map<string, number>; // content hash → last seen ms
  recentSigs: number[][];
}

export class ChatAggregator {
  private readonly channels = new Map<string, ChannelState>();
  constructor(
    private readonly bucketSeconds = 60,
    private readonly repeatWindowMs = 5 * 60_000,
  ) {}

  private state(key: string): ChannelState {
    let s = this.channels.get(key);
    if (!s) {
      s = {
        buckets: new Map(),
        ended: false,
        sessionSenders: new Set(),
        recentHashes: new Map(),
        recentSigs: [],
      };
      this.channels.set(key, s);
    }
    return s;
  }

  ingest(m: ChatInput): void {
    const s = this.state(m.channelKey);
    const t = m.sentAt.getTime();
    const start = Math.floor(t / 1000 / this.bucketSeconds) * this.bucketSeconds * 1000;
    let b = s.buckets.get(start);
    if (!b) {
      b = { messages: 0, senders: new Set(), newChatters: 0, repeated: 0, simSum: 0, simN: 0, emoteOnly: 0 };
      s.buckets.set(start, b);
    }
    b.messages++;
    b.senders.add(m.senderHash);
    if (!s.sessionSenders.has(m.senderHash)) {
      s.sessionSenders.add(m.senderHash);
      b.newChatters++;
    }
    const seen = s.recentHashes.get(m.contentHash);
    if (seen !== undefined && t - seen <= this.repeatWindowMs) b.repeated++;
    s.recentHashes.set(m.contentHash, t);
    if (s.recentHashes.size > 5000) {
      for (const [h, at] of s.recentHashes) if (t - at > this.repeatWindowMs) s.recentHashes.delete(h);
    }
    if (s.recentSigs.length) {
      let max = 0;
      for (const sig of s.recentSigs) max = Math.max(max, minhashSimilarity(sig, m.shingles));
      b.simSum += max;
      b.simN++;
    }
    s.recentSigs.push(m.shingles);
    if (s.recentSigs.length > 20) s.recentSigs.shift();
    if (m.emoteOnly) b.emoteOnly++;
  }

  /** Closes and returns every bucket that ended before `now`. */
  flush(now: Date): ChatBucket[] {
    const out: ChatBucket[] = [];
    for (const [key, s] of this.channels) {
      for (const [start, b] of s.buckets) {
        if (start + this.bucketSeconds * 1000 > now.getTime()) continue;
        out.push({
          channelKey: key,
          bucketStart: new Date(start),
          bucketSeconds: this.bucketSeconds,
          messages: b.messages,
          uniqueChatters: b.senders.size,
          newChatters: b.newChatters,
          repeatedMessages: b.repeated,
          avgSimilarity: b.simN ? Math.round((b.simSum / b.simN) * 1000) / 1000 : null,
          emoteOnly: b.emoteOnly,
        });
        s.buckets.delete(start);
      }
      if (s.ended && s.buckets.size === 0) this.channels.delete(key);
    }
    return out;
  }

  /**
   * Forget per-session chatter identity (called when a stream ends). Open buckets are kept until
   * the next flush so the last minute of chat is not lost; then the state is released.
   */
  resetSession(channelKey: string): void {
    const s = this.channels.get(channelKey);
    if (!s) return;
    s.ended = true;
    s.sessionSenders.clear();
    s.recentHashes.clear();
    s.recentSigs.length = 0;
    if (s.buckets.size === 0) this.channels.delete(channelKey);
  }

  channelsTracked(): number {
    return this.channels.size;
  }
}

/** True when the whole message is covered by emote ranges (Twitch `emotes` tag: "id:0-4,6-10/id2:..."). */
export function twitchEmoteOnly(text: string, emotesTag: string | undefined): boolean {
  if (!emotesTag) return false;
  const covered = new Set<number>();
  for (const part of emotesTag.split('/')) {
    const ranges = part.split(':')[1];
    if (!ranges) continue;
    for (const r of ranges.split(',')) {
      const [a, b] = r.split('-').map(Number);
      if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) continue;
      for (let i = a; i <= b; i++) covered.add(i);
    }
  }
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) if (chars[i] !== ' ' && !covered.has(i)) return false;
  return covered.size > 0;
}
