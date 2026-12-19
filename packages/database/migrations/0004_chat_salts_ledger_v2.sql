-- Per-session random salts for chat pseudonymisation. A salt exists only while its session is live
-- (plus a short grace period); deleting it makes every hash derived from it unlinkable
-- ("crypto-shredding"), even for the operator.
CREATE TABLE chat_session_salts (
  session_id  uuid PRIMARY KEY REFERENCES stream_sessions(id) ON DELETE CASCADE,
  channel_id  uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  salt        bytea NOT NULL CHECK (octet_length(salt) = 32),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_session_salts_channel_idx ON chat_session_salts (channel_id);
ALTER TABLE chat_session_salts ENABLE ROW LEVEL SECURITY;
CREATE POLICY chat_salts_owner_only ON chat_session_salts
  USING (current_user = (SELECT tableowner FROM pg_tables WHERE tablename = 'chat_session_salts'));

-- Evidence ledger v2: each entry also binds the SHA-256 of the exact engine input (samples, chat,
-- events, baseline) that produced it. v1 rows keep verifying with the v1 record format.
ALTER TABLE anomalies ADD COLUMN ledger_version smallint NOT NULL DEFAULT 1 CHECK (ledger_version IN (1, 2));
ALTER TABLE anomalies ADD COLUMN input_hash text CHECK (input_hash IS NULL OR input_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE anomalies ADD CONSTRAINT anomalies_v2_requires_input_hash CHECK (ledger_version = 1 OR input_hash IS NOT NULL);

-- Staged webhook chat is now attributed to the live session whose salt pseudonymised it.
ALTER TABLE chat_message_staging ADD COLUMN session_id uuid REFERENCES stream_sessions(id) ON DELETE CASCADE;
