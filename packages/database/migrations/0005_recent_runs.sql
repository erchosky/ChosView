-- The home page and the forensics index list the newest analysis runs across all channels. Without
-- this index every visit scans and sorts the whole table, which grows by one provisional run per live
-- channel every few minutes.
CREATE INDEX IF NOT EXISTS analysis_runs_created_idx ON analysis_runs (created_at DESC);
