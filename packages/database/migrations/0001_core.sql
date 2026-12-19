-- ChosView core schema. All timestamps are timestamptz and stored in UTC.

CREATE TABLE platforms (
  id          text PRIMARY KEY CHECK (id IN ('twitch', 'kick')),
  name        text NOT NULL,
  api_base    text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platforms (id, name, api_base) VALUES
  ('twitch', 'Twitch', 'https://api.twitch.tv/helix'),
  ('kick', 'Kick', 'https://api.kick.com/public/v1');

-- Catalogue of every data source ChosView can use (see research/endpoints.json).
CREATE TABLE data_sources (
  id                    text PRIMARY KEY,
  platform_id           text REFERENCES platforms(id),
  name                  text NOT NULL,
  kind                  text NOT NULL CHECK (kind IN ('official_api','official_eventsub','official_webhook','official_chat','internal','experimental','simulated')),
  http_method           text,
  endpoint              text,
  auth                  text,
  refresh_hint_seconds  integer,
  reliability           text,
  limitations           text,
  terms_notes           text,
  enabled               boolean NOT NULL DEFAULT true,
  experimental          boolean NOT NULL DEFAULT false,
  last_success_at       timestamptz,
  last_error_at         timestamptz,
  last_error            text,
  consecutive_failures  integer NOT NULL DEFAULT 0,
  request_count         bigint NOT NULL DEFAULT 0,
  avg_latency_ms        real,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT experimental OR kind = 'experimental')
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username       text NOT NULL,
  password_hash  text NOT NULL,
  role           text NOT NULL DEFAULT 'analyst' CHECK (role IN ('admin', 'analyst')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_login_at  timestamptz
);
CREATE UNIQUE INDEX users_username_uq ON users (lower(username));

-- Session id stored as SHA-256 of the cookie token; the token itself never reaches the DB.
CREATE TABLE user_sessions (
  id_hash     text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  ip_hash     text,
  user_agent  text
);
CREATE INDEX user_sessions_expires_idx ON user_sessions (expires_at);

-- A streamer (person/brand) may own channels on several platforms.
CREATE TABLE streamers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name  text NOT NULL,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE channels (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id          text NOT NULL REFERENCES platforms(id),
  platform_channel_id  text NOT NULL,
  login                text NOT NULL,
  display_name         text NOT NULL,
  avatar_url           text,
  banner_url           text,
  description          text,
  broadcaster_type     text,
  verified             boolean,
  platform_created_at  timestamptz,
  language             text,
  category_id          text,
  category_name        text,
  title                text,
  tags                 text[] NOT NULL DEFAULT '{}',
  followers_count      integer,
  followers_source     text,
  followers_at         timestamptz,
  is_live              boolean,
  last_viewer_count    integer,
  streamer_id          uuid REFERENCES streamers(id) ON DELETE SET NULL,
  first_seen_at        timestamptz NOT NULL DEFAULT now(),
  last_refreshed_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform_id, platform_channel_id)
);
CREATE UNIQUE INDEX channels_platform_login_uq ON channels (platform_id, lower(login));
CREATE INDEX channels_login_prefix_idx ON channels (lower(login) text_pattern_ops);
CREATE INDEX channels_display_idx ON channels (lower(display_name) text_pattern_ops);

CREATE TABLE stream_sessions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id          uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  platform_stream_key text NOT NULL,
  started_at          timestamptz NOT NULL,
  ended_at            timestamptz,
  first_sample_at     timestamptz,
  last_sample_at      timestamptz,
  title               text,
  category_id         text,
  category_name       text,
  language            text,
  peak_viewers        integer,
  avg_viewers         real,
  sample_count        integer NOT NULL DEFAULT 0,
  status              text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'ended')),
  end_detected_by     text,
  UNIQUE (channel_id, platform_stream_key),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX stream_sessions_channel_started_idx ON stream_sessions (channel_id, started_at DESC);
CREATE UNIQUE INDEX stream_sessions_one_live_uq ON stream_sessions (channel_id) WHERE status = 'live';

-- Raw time series. One row per observation; duplicates prevented by (channel_id, sampled_at).
CREATE TABLE audience_samples (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  channel_id      uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  session_id      uuid REFERENCES stream_sessions(id) ON DELETE CASCADE,
  sampled_at      timestamptz NOT NULL,
  viewer_count    integer NOT NULL CHECK (viewer_count >= 0),
  source_id       text NOT NULL REFERENCES data_sources(id),
  fetch_latency_ms integer,
  is_stale        boolean NOT NULL DEFAULT false,
  stale_reason    text,
  category_id     text,
  UNIQUE (channel_id, sampled_at)
);
CREATE INDEX audience_samples_session_idx ON audience_samples (session_id, sampled_at);
CREATE INDEX audience_samples_time_brin ON audience_samples USING brin (sampled_at);

-- Hourly aggregate kept after raw samples expire (see retention).
CREATE TABLE audience_rollups_hourly (
  channel_id   uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  bucket       timestamptz NOT NULL,
  session_id   uuid REFERENCES stream_sessions(id) ON DELETE SET NULL,
  samples      integer NOT NULL,
  min_viewers  integer NOT NULL,
  max_viewers  integer NOT NULL,
  avg_viewers  real NOT NULL,
  PRIMARY KEY (channel_id, bucket)
);

-- Aggregated chat statistics. No usernames, user ids or message texts are stored.
CREATE TABLE chat_metrics (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  channel_id         uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  session_id         uuid REFERENCES stream_sessions(id) ON DELETE CASCADE,
  bucket_start       timestamptz NOT NULL,
  bucket_seconds     integer NOT NULL CHECK (bucket_seconds > 0),
  messages           integer NOT NULL DEFAULT 0,
  unique_chatters    integer NOT NULL DEFAULT 0,
  new_chatters       integer NOT NULL DEFAULT 0,
  repeated_messages  integer NOT NULL DEFAULT 0,
  avg_similarity     real,
  emote_only         integer NOT NULL DEFAULT 0,
  source_id          text NOT NULL REFERENCES data_sources(id),
  UNIQUE (channel_id, bucket_start, source_id)
);
CREATE INDEX chat_metrics_session_idx ON chat_metrics (session_id, bucket_start);

-- Transient, privacy-preserving staging for webhook chat (Kick). Only salted hashes. Purged after aggregation.
CREATE TABLE chat_message_staging (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  channel_id   uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  received_at  timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz NOT NULL,
  sender_hash  text NOT NULL,
  content_hash text NOT NULL,
  shingles     integer[] NOT NULL DEFAULT '{}',
  emote_only   boolean NOT NULL DEFAULT false,
  source_id    text NOT NULL REFERENCES data_sources(id)
);
CREATE INDEX chat_message_staging_channel_idx ON chat_message_staging (channel_id, sent_at);

CREATE TABLE platform_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  channel_id  uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  session_id  uuid REFERENCES stream_sessions(id) ON DELETE SET NULL,
  occurred_at timestamptz NOT NULL,
  type        text NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}',
  source_id   text NOT NULL REFERENCES data_sources(id),
  dedupe_key  text NOT NULL UNIQUE
);
CREATE INDEX platform_events_channel_idx ON platform_events (channel_id, occurred_at DESC);

CREATE TABLE algorithm_versions (
  id                text PRIMARY KEY,
  engine_version    text NOT NULL,
  status            text NOT NULL CHECK (status IN ('active', 'experimental', 'retired')),
  description       text NOT NULL,
  parameters        jsonb NOT NULL DEFAULT '{}',
  validation_report jsonb,
  registered_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE baselines (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id         uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  algorithm_version  text NOT NULL REFERENCES algorithm_versions(id),
  computed_at        timestamptz NOT NULL DEFAULT now(),
  session_count      integer NOT NULL,
  stats              jsonb NOT NULL
);
CREATE INDEX baselines_channel_idx ON baselines (channel_id, computed_at DESC);

CREATE TABLE analysis_runs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id         uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  session_id         uuid REFERENCES stream_sessions(id) ON DELETE CASCADE,
  algorithm_version  text NOT NULL REFERENCES algorithm_versions(id),
  provisional        boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  input_hash         text NOT NULL,
  sample_count       integer NOT NULL,
  coverage           real NOT NULL,
  score              real CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
  confidence         real NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  classification     text NOT NULL CHECK (classification IN ('insufficient_data','expected','mild','moderate','significant')),
  result             jsonb NOT NULL
);
CREATE INDEX analysis_runs_channel_idx ON analysis_runs (channel_id, created_at DESC);
CREATE INDEX analysis_runs_session_idx ON analysis_runs (session_id, created_at DESC);

-- Evidence ledger. Append-only, hash-chained per channel (see docs/forensic-methodology.md#integrity).
CREATE TABLE anomalies (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id                   uuid NOT NULL REFERENCES analysis_runs(id) ON DELETE RESTRICT,
  channel_id               uuid NOT NULL REFERENCES channels(id) ON DELETE RESTRICT,
  session_id               uuid REFERENCES stream_sessions(id) ON DELETE RESTRICT,
  platform_id              text NOT NULL REFERENCES platforms(id),
  recorded_at              timestamptz NOT NULL,
  window_start             timestamptz NOT NULL,
  window_end               timestamptz NOT NULL,
  detector                 text NOT NULL,
  evidence_kind            text NOT NULL CHECK (evidence_kind IN ('observation', 'inference', 'hypothesis')),
  severity                 real NOT NULL CHECK (severity >= 0 AND severity <= 1),
  confidence               real NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  title                    text NOT NULL,
  explanation              text NOT NULL,
  alternative_explanations jsonb NOT NULL DEFAULT '[]',
  evidence                 jsonb NOT NULL DEFAULT '{}',
  data_source_ids          text[] NOT NULL,
  sample_range             jsonb NOT NULL,
  algorithm_version        text NOT NULL REFERENCES algorithm_versions(id),
  chain_index              bigint NOT NULL,
  prev_hash                text NOT NULL,
  content_hash             text NOT NULL UNIQUE,
  UNIQUE (channel_id, chain_index)
);
CREATE INDEX anomalies_session_idx ON anomalies (session_id, window_start);

CREATE OR REPLACE FUNCTION chosview_forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('chosview.allow_ledger_purge', true) = 'on' AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'table % is append-only (% blocked)', TG_TABLE_NAME, TG_OP;
END $$;
CREATE TRIGGER anomalies_append_only BEFORE UPDATE OR DELETE ON anomalies
  FOR EACH ROW EXECUTE FUNCTION chosview_forbid_mutation();

CREATE TABLE monitoring_jobs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id        uuid NOT NULL UNIQUE REFERENCES channels(id) ON DELETE CASCADE,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'error')),
  priority          integer NOT NULL DEFAULT 50 CHECK (priority BETWEEN 0 AND 100),
  live_interval_s   integer NOT NULL DEFAULT 60 CHECK (live_interval_s >= 15),
  offline_interval_s integer NOT NULL DEFAULT 180 CHECK (offline_interval_s >= 30),
  chat_enabled      boolean NOT NULL DEFAULT false,
  next_run_at       timestamptz NOT NULL DEFAULT now(),
  last_run_at       timestamptz,
  locked_by         text,
  locked_until      timestamptz,
  consecutive_errors integer NOT NULL DEFAULT 0,
  last_error        text,
  requested_by      text NOT NULL DEFAULT 'visitor' CHECK (requested_by IN ('visitor', 'admin', 'watchlist')),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX monitoring_jobs_due_idx ON monitoring_jobs (next_run_at) WHERE status = 'active';

-- Generic durable task queue (analysis, backfills, maintenance). Claimed with FOR UPDATE SKIP LOCKED.
CREATE TABLE task_queue (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind          text NOT NULL,
  payload       jsonb NOT NULL DEFAULT '{}',
  priority      integer NOT NULL DEFAULT 50,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  run_after     timestamptz NOT NULL DEFAULT now(),
  attempts      integer NOT NULL DEFAULT 0,
  max_attempts  integer NOT NULL DEFAULT 5,
  locked_by     text,
  locked_until  timestamptz,
  last_error    text,
  dedupe_key    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE UNIQUE INDEX task_queue_dedupe_uq ON task_queue (dedupe_key) WHERE status IN ('pending', 'running');
CREATE INDEX task_queue_claim_idx ON task_queue (priority DESC, run_after) WHERE status = 'pending';

CREATE TABLE watchlist_entries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id      uuid NOT NULL UNIQUE REFERENCES channels(id) ON DELETE CASCADE,
  notify_live     boolean NOT NULL DEFAULT true,
  notify_anomaly  boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE alerts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id       uuid REFERENCES channels(id) ON DELETE CASCADE,
  type             text NOT NULL CHECK (type IN ('stream.online', 'stream.offline', 'anomaly.significant', 'source.degraded')),
  severity         text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  title            text NOT NULL,
  body             text NOT NULL,
  ref              jsonb NOT NULL DEFAULT '{}',
  dedupe_key       text NOT NULL UNIQUE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  acknowledged_at  timestamptz,
  delivered_at     timestamptz
);
CREATE INDEX alerts_created_idx ON alerts (created_at DESC);

CREATE TABLE reports (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id         uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  session_id         uuid REFERENCES stream_sessions(id) ON DELETE SET NULL,
  format             text NOT NULL CHECK (format IN ('pdf', 'csv', 'json', 'html')),
  period_start       timestamptz NOT NULL,
  period_end         timestamptz NOT NULL,
  algorithm_version  text,
  run_id             uuid REFERENCES analysis_runs(id) ON DELETE SET NULL,
  input_hash         text NOT NULL,
  content_hash       text NOT NULL,
  byte_size          integer NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reports_channel_idx ON reports (channel_id, created_at DESC);

CREATE TABLE audit_logs (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at        timestamptz NOT NULL DEFAULT now(),
  actor     text NOT NULL,
  action    text NOT NULL,
  target    text,
  details   jsonb NOT NULL DEFAULT '{}',
  ip_hash   text
);
CREATE INDEX audit_logs_at_idx ON audit_logs (at DESC);
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION chosview_forbid_mutation();

-- Shared token buckets so that every process respects the per-client-id platform budget.
CREATE TABLE rate_buckets (
  key          text PRIMARY KEY,
  capacity     real NOT NULL,
  refill_per_s real NOT NULL,
  tokens       real NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  blocked_until timestamptz
);

-- Fixed-window counters for abuse protection of public endpoints.
CREATE TABLE request_counters (
  key           text NOT NULL,
  window_start  timestamptz NOT NULL,
  count         integer NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

CREATE TABLE api_cache (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  expires_at  timestamptz NOT NULL
);
CREATE INDEX api_cache_expires_idx ON api_cache (expires_at);

CREATE TABLE app_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text
);

CREATE TABLE service_heartbeats (
  service     text NOT NULL,
  instance    text NOT NULL,
  started_at  timestamptz NOT NULL,
  last_seen   timestamptz NOT NULL,
  info        jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (service, instance)
);

CREATE TABLE eventsub_subscriptions (
  id               text PRIMARY KEY,
  platform_id      text NOT NULL REFERENCES platforms(id),
  channel_id       uuid REFERENCES channels(id) ON DELETE CASCADE,
  type             text NOT NULL,
  status           text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform_id, channel_id, type)
);

-- Webhook replay protection: message ids seen in the last 24h.
CREATE TABLE webhook_receipts (
  platform_id  text NOT NULL,
  message_id   text NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform_id, message_id)
);
