BEGIN;
-- Rockingest-fed climbing facilities (rocksuite.facility-contribution.v1, facility rules 1; user decisions 2026-11-19).
-- One contribution lineage per producer venue, like climb deliveries: immutable accepted revisions plus their head.
-- No existing record, claim, alias or history row changes.
CREATE TABLE climbing.facility_deliveries (
  id uuid PRIMARY KEY,idempotency_key uuid NOT NULL UNIQUE,facility_id uuid NOT NULL,
  record_id text NOT NULL REFERENCES climbing.records(id),revision bigint NOT NULL CHECK(revision>0),revision_id uuid NOT NULL UNIQUE,
  payload_sha256 text NOT NULL CHECK(payload_sha256~'^[a-f0-9]{64}$'),payload jsonb NOT NULL,
  proof jsonb NOT NULL,receipt jsonb NOT NULL,received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(coalesce(payload->>'contract'='rocksuite.facility-contribution.v1' AND payload->>'schemaVersion'='1',false)),
  CHECK(coalesce(payload->>'idempotencyKey'=idempotency_key::text AND payload->>'facilityId'=facility_id::text
    AND payload->>'revisionId'=revision_id::text AND payload->>'revision'=revision::text,false)),
  CHECK(coalesce(receipt->>'contract'='rocksuite.facility-receipt.v1' AND receipt->>'payloadSha256'=payload_sha256
    AND receipt->>'idempotencyKey'=idempotency_key::text AND receipt->>'revisionId'=revision_id::text
    AND receipt->>'recordId'=record_id,false)),
  UNIQUE(facility_id,revision)
);
CREATE TABLE climbing.facility_heads (
  facility_id uuid PRIMARY KEY,record_id text NOT NULL REFERENCES climbing.records(id),revision bigint NOT NULL CHECK(revision>0),
  revision_id uuid NOT NULL REFERENCES climbing.facility_deliveries(revision_id),
  operation text NOT NULL CHECK(operation IN('UPSERT','WITHDRAW'))
);
CREATE INDEX facility_heads_record ON climbing.facility_heads(record_id);
CREATE TRIGGER facility_deliveries_immutable BEFORE UPDATE OR DELETE ON climbing.facility_deliveries
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER facility_deliveries_no_truncate BEFORE TRUNCATE ON climbing.facility_deliveries
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
  GRANT SELECT,INSERT ON climbing.facility_deliveries TO climbing_runtime;
  GRANT SELECT,INSERT,UPDATE ON climbing.facility_heads TO climbing_runtime;
 END IF;
END $$;
-- The new list is a superset of the old one, so existing rows already satisfy it. NOT VALID skips re-reading
-- every history row (338 MB on 2026-11-19); new rows are checked as before.
ALTER TABLE climbing.changes DROP CONSTRAINT changes_operation_check;
ALTER TABLE climbing.changes ADD CONSTRAINT changes_operation_check CHECK(operation IN(
  'CREATE','CONTRIBUTE','EDIT','MERGE','OBSERVE','MEDIA','GROUPING_POLICY','CLIMB_DELIVERY','SOURCE_WITHDRAWAL','COMMUNITY_VOTE',
  'FACILITY_DELIVERY')) NOT VALID;
INSERT INTO climbing.migrations(version) VALUES(25);
COMMIT;
