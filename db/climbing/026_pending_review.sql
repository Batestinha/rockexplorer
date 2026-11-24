BEGIN;
-- Human review moves to Rockdev (2026-11-24). A record is pending only when its state says so.
-- A missing review key is accepted, so this migration does not rewrite a single existing row.
-- The viewer (readable_ids) hides a pending record and anything that structurally depends on it,
-- the same way an archived record is hidden. The editor list (editor_readable_ids) is unchanged
-- and still returns every record. Editor outlines use editor_outline_ids: pending members count,
-- archived members do not, so a published outline does not move when a pending child arrives.
CREATE OR REPLACE FUNCTION climbing.readable_ids(audiences text[]) RETURNS TABLE(id text)
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE hidden(id) AS (
    SELECT r.id FROM climbing.records r
      WHERE r.state#>>'{record,stage}'='ARCHIVED' OR r.state#>>'{record,review}'='PENDING'
    UNION SELECT r.record_id FROM climbing.structural_references r JOIN hidden h ON h.id=r.target_id
  ) SELECT r.id FROM climbing.records r WHERE NOT EXISTS(SELECT 1 FROM hidden h WHERE h.id=r.id)
$$;
CREATE OR REPLACE FUNCTION climbing.editor_outline_ids(audiences text[]) RETURNS TABLE(id text)
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE hidden(id) AS (
    SELECT r.id FROM climbing.records r WHERE r.state#>>'{record,stage}'='ARCHIVED'
    UNION SELECT r.record_id FROM climbing.structural_references r JOIN hidden h ON h.id=r.target_id
  ) SELECT r.id FROM climbing.records r WHERE NOT EXISTS(SELECT 1 FROM hidden h WHERE h.id=r.id)
$$;
CREATE OR REPLACE FUNCTION climbing.record_audiences(subject text) RETURNS text[] LANGUAGE sql STABLE AS $$
  WITH RECURSIVE closure(id) AS (
    SELECT subject UNION SELECT r.target_id FROM climbing.structural_references r JOIN closure c ON c.id=r.record_id
  ) SELECT CASE WHEN bool_or(r.id IS NULL OR r.state#>>'{record,stage}'='ARCHIVED' OR r.state#>>'{record,review}'='PENDING') THEN '{}'::text[]
    ELSE ARRAY['PUBLIC','MEMBERS','PRIVATE'] END FROM closure c LEFT JOIN climbing.records r ON r.id=c.id
$$;

-- One receipt per accepted revision. Field values only: no source text, prompt or model output.
CREATE TABLE climbing.review_receipts (
  record_id text NOT NULL REFERENCES climbing.records(id),
  revision bigint NOT NULL CHECK(revision>0),
  request_id uuid NOT NULL,
  actor_id text NOT NULL,
  contribution_key text NOT NULL,
  fields jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(record_id,revision)
);
-- Rockingest pages new receipts by this order. The cursor is the last row, not a timestamp alone.
CREATE INDEX review_receipts_created ON climbing.review_receipts (created_at, record_id, revision);
CREATE TRIGGER review_receipts_immutable BEFORE UPDATE OR DELETE ON climbing.review_receipts
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER review_receipts_no_truncate BEFORE TRUNCATE ON climbing.review_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
  GRANT SELECT,INSERT ON climbing.review_receipts TO climbing_runtime;
 END IF;
END $$;
-- The new list is a superset of the old one. NOT VALID skips re-reading history.
ALTER TABLE climbing.changes DROP CONSTRAINT changes_operation_check;
ALTER TABLE climbing.changes ADD CONSTRAINT changes_operation_check CHECK(operation IN(
  'CREATE','CONTRIBUTE','EDIT','MERGE','OBSERVE','MEDIA','GROUPING_POLICY','CLIMB_DELIVERY','SOURCE_WITHDRAWAL','COMMUNITY_VOTE',
  'FACILITY_DELIVERY','ACCEPT_REVIEW')) NOT VALID;
INSERT INTO climbing.migrations(version) VALUES(26);
COMMIT;
