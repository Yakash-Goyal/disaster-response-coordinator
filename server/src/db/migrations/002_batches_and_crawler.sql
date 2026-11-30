-- =====================================================================
-- 002_batches_and_crawler.sql
--
-- End-term change: reports are no longer processed one by one.
--   * Every source (form, mock feed, Mastodon, Bluesky, Telegram) only
--     QUEUES a raw report.
--   * Every BATCH_WINDOW_SECONDS the batch processor takes everything in
--     the queue and processes it together (one AI call per batch).
--   * Crawled posts usually have no GPS, so a report's location may be
--     unknown until the AI finds a place name or a commander pins it.
-- =====================================================================

-- ---------------------------------------------------------------------
-- One row per batch run: what went in and what came out
-- ---------------------------------------------------------------------
CREATE TABLE report_batches (
  id                 SERIAL PRIMARY KEY,
  status             TEXT NOT NULL DEFAULT 'processing'
                       CHECK (status IN ('processing', 'done', 'failed')),
  method             TEXT CHECK (method IN ('ai', 'rules')),    -- how the batch was classified
  report_count       INTEGER NOT NULL DEFAULT 0,
  incidents_created  INTEGER NOT NULL DEFAULT 0,
  incidents_updated  INTEGER NOT NULL DEFAULT 0,
  needs_location     INTEGER NOT NULL DEFAULT 0,
  skipped            INTEGER NOT NULL DEFAULT 0,
  ai_calls           INTEGER NOT NULL DEFAULT 0,
  summary            TEXT NOT NULL DEFAULT '',                    -- one readable sentence
  error              TEXT,
  started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at        TIMESTAMPTZ
);

CREATE INDEX report_batches_started_idx ON report_batches (started_at DESC);

-- ---------------------------------------------------------------------
-- Reports: queue status, origin platform, and an optional location
-- ---------------------------------------------------------------------
ALTER TABLE reports
  ALTER COLUMN location DROP NOT NULL,
  -- Which platform a social media report came from (NULL for the form)
  ADD COLUMN platform TEXT CHECK (platform IN ('mock', 'mastodon', 'bluesky', 'telegram')),
  -- The post's id on that platform, so the same post is never stored twice
  ADD COLUMN external_id TEXT,
  ADD COLUMN url TEXT,                                            -- link to the original post
  -- Existing rows were already processed one by one, so they start as 'processed'
  ADD COLUMN processing_status TEXT NOT NULL DEFAULT 'processed'
    CHECK (processing_status IN ('queued', 'processing', 'processed', 'needs_location', 'skipped')),
  ADD COLUMN skip_reason TEXT,                                    -- why a report was skipped
  ADD COLUMN triage JSONB,                                        -- the agent's last classification
  ADD COLUMN batch_id INTEGER REFERENCES report_batches(id) ON DELETE SET NULL,
  ADD CONSTRAINT reports_platform_external_unique UNIQUE (platform, external_id);

-- New reports enter the queue
ALTER TABLE reports ALTER COLUMN processing_status SET DEFAULT 'queued';

CREATE INDEX reports_processing_status_idx ON reports (processing_status);
CREATE INDEX reports_batch_idx ON reports (batch_id);

-- ---------------------------------------------------------------------
-- Crawler cursors: where each source stopped reading last time, so a
-- restart continues from there instead of reading everything again
-- ---------------------------------------------------------------------
CREATE TABLE crawler_state (
  source      TEXT PRIMARY KEY,       -- e.g. 'mastodon:chennairains', 'bluesky:chennai flood', 'telegram'
  cursor      TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
