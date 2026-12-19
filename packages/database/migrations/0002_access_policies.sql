-- Access policies. A read-only role for reporting/BI connections. Created only when the
-- migrating user is allowed to create roles (e.g. Docker superuser); otherwise skipped.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chosview_readonly') THEN
    BEGIN
      CREATE ROLE chosview_readonly NOLOGIN;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'skipping chosview_readonly role (insufficient privilege)';
      RETURN;
    END;
  END IF;
  EXECUTE 'GRANT USAGE ON SCHEMA public TO chosview_readonly';
  EXECUTE 'GRANT SELECT ON platforms, data_sources, channels, stream_sessions, audience_samples,
           audience_rollups_hourly, chat_metrics, platform_events, algorithm_versions, baselines,
           analysis_runs, anomalies, reports TO chosview_readonly';
END $$;

-- Row level security on credential-bearing tables: only the owning application role may read them.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_owner_only ON users USING (current_user = (SELECT tableowner FROM pg_tables WHERE tablename = 'users'));
CREATE POLICY sessions_owner_only ON user_sessions USING (current_user = (SELECT tableowner FROM pg_tables WHERE tablename = 'user_sessions'));
