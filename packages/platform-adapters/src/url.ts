import { LOGIN_PATTERNS, type Platform } from '@chosview/shared-types';

export interface ParsedChannelInput {
  /** null = the user did not specify; search both platforms */
  platform: Platform | null;
  login: string;
  fromUrl: boolean;
}

const HOSTS: Record<string, Platform> = {
  'twitch.tv': 'twitch',
  'www.twitch.tv': 'twitch',
  'm.twitch.tv': 'twitch',
  'kick.com': 'kick',
  'www.kick.com': 'kick',
};

const RESERVED: Record<Platform, Set<string>> = {
  twitch: new Set([
    'directory',
    'videos',
    'settings',
    'subscriptions',
    'inventory',
    'drops',
    'wallet',
    'search',
    'p',
    'downloads',
    'jobs',
    'turbo',
    'friends',
    'messages',
    'payments',
    'login',
    'signup',
    'clip',
    'moderator',
    'popout',
    'embed',
  ]),
  kick: new Set([
    'categories',
    'category',
    'browse',
    'following',
    'search',
    'dashboard',
    'settings',
    'video',
    'videos',
    'clips',
    'login',
    'signup',
    'terms-of-service',
    'privacy-policy',
    'community-guidelines',
    'dmca-policy',
    'help',
    'api',
  ]),
};

/**
 * Parses user input that may be a login, "platform:login", or a channel URL.
 *
 * SSRF defence: the URL is only *parsed* — ChosView never fetches user-supplied URLs. Only the two
 * known hostnames are accepted, credentials/ports are rejected, and the login is validated against
 * the platform's character set before it is ever placed in an outgoing API request.
 */
export function parseChannelInput(raw: string): ParsedChannelInput | null {
  const input = raw.trim();
  if (!input || input.length > 200) return null;

  const prefixed = /^(twitch|kick)\s*[:/]\s*@?([A-Za-z0-9_-]{1,25})$/i.exec(input);
  if (prefixed) return validate(prefixed[1]!.toLowerCase() as Platform, prefixed[2]!, false);

  const looksLikeUrl = /^[a-z]+:\/\//i.test(input) || /^(www\.|m\.)?(twitch\.tv|kick\.com)\//i.test(input);
  if (looksLikeUrl) {
    let url: URL;
    try {
      url = new URL(/^[a-z]+:\/\//i.test(input) ? input : `https://${input}`);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.port) return null;
    const platform = HOSTS[url.hostname.toLowerCase()];
    if (!platform) return null;
    const segment = decodeURIComponent(url.pathname.split('/').filter(Boolean)[0] ?? '');
    if (!segment || RESERVED[platform].has(segment.toLowerCase())) return null;
    return validate(platform, segment.replace(/^@/, ''), true);
  }

  const bare = input.replace(/^@/, '');
  if (!/^[A-Za-z0-9_-]{1,25}$/.test(bare)) return null;
  // Hyphens are only valid on Kick.
  return { platform: bare.includes('-') ? 'kick' : null, login: bare.toLowerCase(), fromUrl: false };
}

function validate(platform: Platform, login: string, fromUrl: boolean): ParsedChannelInput | null {
  const l = login.toLowerCase();
  return LOGIN_PATTERNS[platform].test(l) ? { platform, login: l, fromUrl } : null;
}

export function isValidLogin(platform: Platform, login: string): boolean {
  return LOGIN_PATTERNS[platform].test(login.toLowerCase());
}
