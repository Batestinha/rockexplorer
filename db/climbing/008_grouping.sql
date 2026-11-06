BEGIN;
ALTER TABLE climbing.changes DROP CONSTRAINT changes_operation_check;
ALTER TABLE climbing.changes ADD CONSTRAINT changes_operation_check CHECK(operation IN ('CREATE','CONTRIBUTE','EDIT','MERGE','OBSERVE','MEDIA','GROUPING_POLICY'));
ALTER TABLE climbing.mutations ADD COLUMN request jsonb;
-- The initial policy is imported with the checked owner snapshot. Do not guess
-- deployment-specific distances from application defaults.
CREATE TABLE climbing.grouping_policy_revisions (
  revision bigint PRIMARY KEY CHECK(revision>0),
  policy jsonb NOT NULL CHECK(jsonb_typeof(policy)='object'),
  actor text NOT NULL,
  mutation_id uuid NOT NULL,
  source_snapshot_id uuid REFERENCES climbing.backfills(snapshot_id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK((policy->>'revision')::bigint=revision),
  UNIQUE(actor,mutation_id)
);
CREATE TRIGGER grouping_policy_immutable BEFORE UPDATE OR DELETE ON climbing.grouping_policy_revisions
 FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER grouping_policy_no_truncate BEFORE TRUNCATE ON climbing.grouping_policy_revisions
 FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
   GRANT SELECT,INSERT ON climbing.grouping_policy_revisions TO climbing_runtime;
 END IF;
END $$;
INSERT INTO climbing.migrations(version) VALUES(8);
COMMIT;
