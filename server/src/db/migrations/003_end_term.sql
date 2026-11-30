-- =====================================================================
-- 003_end_term.sql : the rest of the end-term features
--
--   * urgency aging and manual re-prioritisation (TODO 18, 19)
--   * merging incidents (TODO 20)
--   * Supervisor Agent recommendations with escalation reasons (TODO 30-32)
--   * user accounts that can be switched off (TODO 23)
--   * multi-stop trips for supply trucks (TODO 25)
--   * weather alerts from Open-Meteo as a report platform (TODO 11)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Incidents
-- ---------------------------------------------------------------------
ALTER TABLE incidents
  -- Points added while an incident waits for a unit (urgency aging)
  ADD COLUMN urgency_aging NUMERIC(5, 1) NOT NULL DEFAULT 0,
  -- Points a commander added or removed by hand (re-prioritisation)
  ADD COLUMN urgency_adjustment INTEGER NOT NULL DEFAULT 0
    CHECK (urgency_adjustment BETWEEN -30 AND 30),
  ADD COLUMN urgency_adjustment_reason TEXT,
  -- Set when a commander merged this incident into another one
  ADD COLUMN merged_into_id INTEGER REFERENCES incidents(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------
-- Dispatch decisions: who asked for it, and why a human must decide
-- ---------------------------------------------------------------------
ALTER TABLE dispatch_decisions
  ADD COLUMN requested_by TEXT NOT NULL DEFAULT 'commander'
    CHECK (requested_by IN ('commander', 'supervisor')),
  -- e.g. {low_confidence, high_stakes, unit_conflict}: shown as "Needs your decision"
  ADD COLUMN escalation TEXT[] NOT NULL DEFAULT '{}';

-- ---------------------------------------------------------------------
-- Users: an admin can switch an account off instead of deleting it
-- ---------------------------------------------------------------------
ALTER TABLE users ADD COLUMN active BOOLEAN NOT NULL DEFAULT true;

-- ---------------------------------------------------------------------
-- Multi-stop trips: a supply truck serving several incidents in one trip.
-- The truck's CURRENT stop is still resources.assigned_incident_id;
-- this table lists every stop of the trip in visiting order.
-- ---------------------------------------------------------------------
CREATE TABLE unit_stops (
  id           SERIAL PRIMARY KEY,
  resource_id  INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  incident_id  INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,                  -- 1 = first stop
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (resource_id, incident_id)
);

CREATE INDEX unit_stops_resource_idx ON unit_stops (resource_id, status);

-- ---------------------------------------------------------------------
-- Reports: weather alerts come from Open-Meteo
-- ---------------------------------------------------------------------
ALTER TABLE reports DROP CONSTRAINT reports_platform_check;
ALTER TABLE reports ADD CONSTRAINT reports_platform_check
  CHECK (platform IN ('mock', 'mastodon', 'bluesky', 'telegram', 'open_meteo'));
