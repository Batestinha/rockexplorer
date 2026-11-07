BEGIN;
-- What an import still lacks before the owner shows it beyond the editor: one row per
-- record and reason, rebuilt from the complete graph on every source projection. The
-- held record keeps its private source claims; nothing here rewrites evidence.
CREATE TABLE climbing.import_findings (
  record_id text NOT NULL REFERENCES climbing.records(id),
  code text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_id text,
  noted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(record_id,code)
);
CREATE INDEX import_findings_source ON climbing.import_findings(source_id);
CREATE INDEX import_findings_code ON climbing.import_findings(code);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
  GRANT SELECT,INSERT,UPDATE,DELETE ON climbing.import_findings TO climbing_runtime;
 END IF;
END $$;
INSERT INTO climbing.migrations(version) VALUES(11);
COMMIT;
