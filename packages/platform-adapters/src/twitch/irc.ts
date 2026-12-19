/**
 * Minimal read-only Twitch chat client over the documented IRC WebSocket endpoint.
 * Default mode authenticates with a user token (scope chat:read) as documented by Twitch.
 * Anonymous mode ("justinfan") is undocumented → experimental, off unless explicitly enabled.
 */

export interface IrcMessage {
  tags: Record<string, string>;
  prefix: string | null;
  command: string;
  params: string[];
}

function unescapeTag(v: string): string {
  return v.replace(/\\(.)/g, (_, c: string) => ({ ':': ';', s: ' ', '\\': '\\', r: '\r', n: '\n' })[c] ?? c);
}

export function parseIrcLine(line: string): IrcMessage | null {
  let rest = line.replace(/\r?\n$/, '');
  if (!rest) return null;
  const tags: Record<string, string> = {};
  if (rest.startsWith('@')) {
    const sp = rest.indexOf(' ');
    if (sp < 0) return null;
    for (const kv of rest.slice(1, sp).split(';')) {
      const eq = kv.indexOf('=');
      if (eq < 0) tags[kv] = '';
      else tags[kv.slice(0, eq)] = unescapeTag(kv.slice(eq + 1));
    }
    rest = rest.slice(sp + 1);
  }
  let prefix: string | null = null;
  if (rest.startsWith(':')) {
    const sp = rest.indexOf(' ');
    if (sp < 0) return null;
    prefix = rest.slice(1, sp);
    rest = rest.slice(sp + 1);
  }
  const params: string[] = [];
  const trailingAt = rest.indexOf(' :');
  let trailing: string | null = null;
  if (trailingAt >= 0) {
    trailing = rest.slice(trailingAt + 2);
    rest = rest.slice(0, trailingAt);
  }
  const parts = rest.split(' ').filter(Boolean);
  const command = parts.shift();
  if (!command) return null;
  params.push(...parts);
  if (trailing !== null) params.push(trailing);
  return { tags, prefix, command, params };
}

export interface ChatMessageEvent {
  channelLogin: string;
  roomId: string | null;
  senderId: string;
  text: string;
  sentAt: Date;
  emotesTag: string | undefined;
}

export interface TwitchChatOptions {
  mode: 'authenticated' | 'anonymous';
  login?: string;
  token?: string;
  onMessage: (m: ChatMessageEvent) => void;
  onState?: (state: 'connecting' | 'connected' | 'disconnected', detail?: string) => void;
  url?: string;
  WebSocketImpl?: typeof WebSocket;
}

export class TwitchChatClient {
  private ws: WebSocket | null = null;
  private readonly joined = new Set<string>();
  private readonly joinQueue: string[] = [];
  private joinTimes: number[] = [];
  private reconnectDelay = 1000;
  private closedByUser = false;
  private joinTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lastMessageAt = 0;
  connected = false;

  constructor(private readonly opts: TwitchChatOptions) {}

  start(): void {
    this.closedByUser = false;
    this.connect();
    this.joinTimer ??= setInterval(() => this.drainJoins(), 600);
    this.pingTimer ??= setInterval(() => {
      // Twitch sends PING about every 5 minutes; if silent for 7, reconnect.
      if (this.connected && Date.now() - this.lastMessageAt > 7 * 60_000) this.ws?.close();
    }, 60_000);
  }

  stop(): void {
    this.closedByUser = true;
    if (this.joinTimer) clearInterval(this.joinTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.joinTimer = this.pingTimer = null;
    this.ws?.close();
  }

  join(login: string): void {
    const l = login.toLowerCase();
    if (!/^[a-z0-9_]{1,25}$/.test(l) || this.joined.has(l)) return;
    this.joined.add(l);
    if (this.connected) this.joinQueue.push(l);
  }

  part(login: string): void {
    const l = login.toLowerCase();
    if (!this.joined.delete(l)) return;
    if (this.connected) this.send(`PART #${l}`);
  }

  channels(): string[] {
    return [...this.joined];
  }

  private send(line: string): void {
    if (this.ws && this.ws.readyState === 1) this.ws.send(line);
  }

  /** Documented limit: 20 join attempts per 10 seconds for a normal account. We stay under 15. */
  private drainJoins(): void {
    const now = Date.now();
    this.joinTimes = this.joinTimes.filter((t) => now - t < 10_000);
    while (this.joinQueue.length && this.joinTimes.length < 15 && this.connected) {
      const l = this.joinQueue.shift()!;
      if (!this.joined.has(l)) continue;
      this.send(`JOIN #${l}`);
      this.joinTimes.push(now);
    }
  }

  private connect(): void {
    const WS = this.opts.WebSocketImpl ?? WebSocket;
    this.opts.onState?.('connecting');
    const ws = new WS(this.opts.url ?? 'wss://irc-ws.chat.twitch.tv:443');
    this.ws = ws;
    ws.onopen = () => {
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      if (this.opts.mode === 'authenticated') {
        ws.send(`PASS oauth:${(this.opts.token ?? '').replace(/^oauth:/, '')}`);
        ws.send(`NICK ${(this.opts.login ?? '').toLowerCase()}`);
      } else {
        ws.send('PASS SCHMOOPIIE');
        ws.send(`NICK justinfan${Math.floor(10000 + Math.random() * 80000)}`);
      }
    };
    ws.onmessage = (ev: MessageEvent) => {
      this.lastMessageAt = Date.now();
      for (const line of String(ev.data).split('\r\n')) this.handle(line);
    };
    ws.onclose = () => {
      this.connected = false;
      this.opts.onState?.('disconnected');
      if (this.closedByUser) return;
      const delay = this.reconnectDelay;
      this.reconnectDelay = Math.min(60_000, this.reconnectDelay * 2);
      setTimeout(() => this.connect(), delay + Math.random() * 500);
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  private handle(line: string): void {
    const m = parseIrcLine(line);
    if (!m) return;
    switch (m.command) {
      case 'PING':
        this.send(`PONG :${m.params[0] ?? 'tmi.twitch.tv'}`);
        break;
      case '001':
        this.connected = true;
        this.reconnectDelay = 1000;
        this.opts.onState?.('connected');
        this.joinQueue.length = 0;
        this.joinQueue.push(...this.joined);
        break;
      case 'RECONNECT':
        this.ws?.close();
        break;
      case 'NOTICE':
        if (/authentication failed|improperly formatted auth/i.test(m.params.at(-1) ?? '')) {
          this.opts.onState?.('disconnected', 'authentication failed');
          this.closedByUser = true;
          this.ws?.close();
        }
        break;
      case 'PRIVMSG': {
        const channel = (m.params[0] ?? '').replace(/^#/, '');
        const text = m.params[1] ?? '';
        const senderId = m.tags['user-id'] ?? m.prefix?.split('!')[0] ?? '';
        if (!channel || !senderId) return;
        const ts = Number(m.tags['tmi-sent-ts']);
        this.opts.onMessage({
          channelLogin: channel,
          roomId: m.tags['room-id'] ?? null,
          senderId,
          text,
          sentAt: Number.isFinite(ts) && ts > 0 ? new Date(ts) : new Date(),
          emotesTag: m.tags.emotes || undefined,
        });
        break;
      }
      default:
        break;
    }
  }
}
