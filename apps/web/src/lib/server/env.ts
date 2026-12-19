import 'server-only';

export const env = {
  publicOrigin: process.env.CHOSVIEW_PUBLIC_ORIGIN ?? 'http://localhost:3000',
  hashSalt: process.env.CHOSVIEW_HASH_SALT ?? '',
  simulated: process.env.CHOSVIEW_SIMULATED_PLATFORMS === 'true',
  engineUrl: process.env.FORENSIC_ENGINE_URL ?? 'http://localhost:8000',
  engineToken: process.env.FORENSIC_ENGINE_TOKEN ?? '',
  trustProxy: process.env.CHOSVIEW_TRUST_PROXY === 'true',
  twitchEventSubSecret: process.env.TWITCH_EVENTSUB_SECRET ?? '',
  kickWebhooks: process.env.KICK_WEBHOOKS_ENABLED === 'true',
  secureCookies: (process.env.CHOSVIEW_PUBLIC_ORIGIN ?? '').startsWith('https://'),
  production: process.env.NODE_ENV === 'production',
};

/** Which credentials are present — booleans only; values never leave the server. */
export function credentialStatus() {
  const has = (k: string) => Boolean(process.env[k] && process.env[k]!.length > 0);
  return {
    twitchApp: has('TWITCH_CLIENT_ID') && has('TWITCH_CLIENT_SECRET'),
    twitchUserToken: has('TWITCH_USER_ACCESS_TOKEN') || has('TWITCH_USER_REFRESH_TOKEN'),
    twitchChat: has('TWITCH_CHAT_LOGIN') && has('TWITCH_CHAT_TOKEN'),
    twitchEventSub: has('TWITCH_EVENTSUB_CALLBACK_URL') && has('TWITCH_EVENTSUB_SECRET'),
    kickApp: has('KICK_CLIENT_ID') && has('KICK_CLIENT_SECRET'),
    kickWebhooks: process.env.KICK_WEBHOOKS_ENABLED === 'true',
    engineToken: has('FORENSIC_ENGINE_TOKEN'),
    hashSalt: (process.env.CHOSVIEW_HASH_SALT ?? '').length >= 16,
    adminPassword: has('CHOSVIEW_ADMIN_PASSWORD'),
    alertWebhook: has('ALERT_WEBHOOK_URL'),
    simulated: process.env.CHOSVIEW_SIMULATED_PLATFORMS === 'true',
  };
}
