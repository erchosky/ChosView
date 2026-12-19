-- Indexes for evidence lookups by run and event lookups by session (used by every analysis and report).
CREATE INDEX IF NOT EXISTS anomalies_run_idx ON anomalies (run_id);
CREATE INDEX IF NOT EXISTS platform_events_session_idx ON platform_events (session_id, occurred_at) WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS alerts_channel_idx ON alerts (channel_id, created_at DESC);
-- Covering index for the collector's per-batch live-session lookup.
CREATE INDEX IF NOT EXISTS stream_sessions_live_idx ON stream_sessions (channel_id) INCLUDE (id, platform_stream_key) WHERE status = 'live';
