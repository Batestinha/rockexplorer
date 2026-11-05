BEGIN;
CREATE TABLE climbing.backfills (
  snapshot_id uuid PRIMARY KEY,
  snapshot_sha256 text NOT NULL CHECK(snapshot_sha256 ~ '^[a-f0-9]{64}$'),
  receipt jsonb NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE climbing.imported_records (
  record_id text REFERENCES climbing.records(id),
  origin text NOT NULL CHECK(origin IN ('rockdev','rockdb')),
  legacy_id text NOT NULL,
  legacy_revision text NOT NULL,
  payload_sha256 text NOT NULL CHECK(payload_sha256 ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL,
  snapshot_id uuid NOT NULL REFERENCES climbing.backfills(snapshot_id),
  PRIMARY KEY(origin,legacy_id)
);
CREATE TRIGGER backfills_immutable BEFORE UPDATE OR DELETE ON climbing.backfills
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER backfills_no_truncate BEFORE TRUNCATE ON climbing.backfills
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER imported_records_immutable BEFORE UPDATE OR DELETE ON climbing.imported_records
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER imported_records_no_truncate BEFORE TRUNCATE ON climbing.imported_records
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
INSERT INTO climbing.migrations(version) VALUES(2);
COMMIT;
