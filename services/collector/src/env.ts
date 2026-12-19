import { z } from 'zod';

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  FORENSIC_ENGINE_URL: z.string().url().default('http://localhost:8000'),
  FORENSIC_ENGINE_TOKEN: z.string().optional().default(''),
  TWITCH_CHAT_LOGIN: z.string().optional().default(''),
  TWITCH_CHAT_TOKEN: z.string().optional().default(''),
  TWITCH_EVENTSUB_CALLBACK_URL: z.string().optional().default(''),
  TWITCH_EVENTSUB_SECRET: z.string().optional().default(''),
  KICK_WEBHOOKS_ENABLED: z.string().optional().default('false'),
  CHOSVIEW_EXPERIMENTAL_TWITCH_ANON_IRC: z.string().optional().default('false'),
  CHOSVIEW_ARCHIVE_DIR: z.string().optional().default(''),
  ALERT_WEBHOOK_URL: z.string().optional().default(''),
  COLLECTOR_HEALTH_PORT: z.coerce.number().int().default(8081),
});

export type CollectorEnv = z.infer<typeof Env>;

export function loadEnv(): CollectorEnv {
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid collector configuration: ${msg}`);
  }
  return parsed.data;
}
