BEGIN;
ALTER TABLE climbing.climb_deliveries DROP CONSTRAINT climb_deliveries_payload_check;
ALTER TABLE climbing.climb_deliveries ADD CONSTRAINT climb_deliveries_payload_check CHECK(coalesce(
  ((payload->>'contract'='rocksuite.climb-delivery.v1' AND payload->>'schemaVersion'='1') OR
   (payload->>'contract'='rocksuite.source-contribution.v2' AND payload->>'schemaVersion'='2'))
  AND NOT payload?'facts',false));
CREATE TABLE climbing.contract_activation (
  version integer PRIMARY KEY,active boolean NOT NULL DEFAULT false,release_evidence jsonb,
  activated_at timestamptz
);
CREATE TABLE climbing.identity_merges (
  mutation_id uuid PRIMARY KEY,source_id text NOT NULL,target_id text NOT NULL,
  before_state jsonb NOT NULL,after_state jsonb NOT NULL,evidence jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE climbing.identity_merge_reversals (
  mutation_id uuid PRIMARY KEY,merge_id uuid UNIQUE NOT NULL REFERENCES climbing.identity_merges(mutation_id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER identity_merges_immutable BEFORE UPDATE OR DELETE ON climbing.identity_merges
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER identity_merges_no_truncate BEFORE TRUNCATE ON climbing.identity_merges
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER identity_merge_reversals_immutable BEFORE UPDATE OR DELETE ON climbing.identity_merge_reversals
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER identity_merge_reversals_no_truncate BEFORE TRUNCATE ON climbing.identity_merge_reversals
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
INSERT INTO climbing.contract_activation(version) VALUES(2);
CREATE TABLE climbing.community_vote_events (
  event_id uuid PRIMARY KEY,
  climb_id text NOT NULL,
  voter_id uuid NOT NULL,
  revision bigint NOT NULL CHECK(revision>0 AND revision<=9007199254740991),
  payload_sha256 text NOT NULL CHECK(payload_sha256 ~ '^[a-f0-9]{64}$'),
  event jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(climb_id,voter_id,revision)
);
CREATE INDEX community_vote_events_climb ON climbing.community_vote_events(climb_id,voter_id,revision DESC);
CREATE TRIGGER community_vote_events_immutable BEFORE UPDATE OR DELETE ON climbing.community_vote_events
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER community_vote_events_no_truncate BEFORE TRUNCATE ON climbing.community_vote_events
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
CREATE TABLE climbing.consensus_history_events (
  event_id uuid PRIMARY KEY,climb_id text NOT NULL,event jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER consensus_history_events_immutable BEFORE UPDATE OR DELETE ON climbing.consensus_history_events
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER consensus_history_events_no_truncate BEFORE TRUNCATE ON climbing.consensus_history_events
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
ALTER TABLE climbing.changes DROP CONSTRAINT changes_operation_check;
ALTER TABLE climbing.changes ADD CONSTRAINT changes_operation_check CHECK(operation IN(
  'CREATE','CONTRIBUTE','EDIT','MERGE','OBSERVE','MEDIA','GROUPING_POLICY','CLIMB_DELIVERY','SOURCE_WITHDRAWAL','COMMUNITY_VOTE'));
CREATE OR REPLACE FUNCTION climbing.require_container_levels() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM climbing.records child LEFT JOIN climbing.records parent ON parent.id=child.state#>>'{record,parentId}'
  WHERE (child.id=NEW.id OR child.state#>>'{record,parentId}'=NEW.id) AND (
   child.state#>>'{record,kind}'='LOW_CLIFF' OR
   child.state#>>'{record,kind}'='REGION' AND child.state#>>'{record,parentId}' IS NOT NULL OR
   child.state#>>'{record,kind}'='AREA' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'REGION'
    AND NOT(child.state#>>'{record,parentId}' IS NULL AND coalesce(child.state#>>'{record,parentOmission,element}','')='region') OR
   child.state#>>'{record,kind}'='SECTOR' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'AREA'
    AND NOT(child.state#>>'{record,parentId}' IS NULL AND coalesce(child.state#>>'{record,parentOmission,element}','')='area') OR
   child.state#>>'{record,kind}' IN('BOULDER','CLIFF') AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'SECTOR'
    AND NOT(child.state#>>'{record,parentId}' IS NULL AND coalesce(child.state#>>'{record,parentOmission,element}','')='sector') OR
   child.state#>'{record,climb}' IS NOT NULL AND (
    CASE WHEN child.state#>>'{record,climb,ownership}'='ROCK' THEN
      child.state#>>'{record,parentId}' IS DISTINCT FROM child.state#>>'{record,climb,rockId}' OR
      child.state#>>'{record,parentId}' IS NULL OR
      coalesce(parent.state#>>'{record,kind}','') NOT IN('BOULDER','CLIFF')
    ELSE child.state#>>'{record,parentId}' IS DISTINCT FROM child.state#>>'{record,climb,sectorId}' OR
      child.state#>>'{record,parentId}' IS NOT NULL AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'SECTOR' END) OR
   child.state#>'{record,climb}' IS NULL AND (
    child.state#>>'{record,kind}'='ROUTE' AND coalesce(parent.state#>>'{record,kind}','') NOT IN('BOULDER','CLIFF','SECTOR') OR
    child.state#>>'{record,kind}'='PITCH' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'ROUTE')
  )) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid RockSuite ancestry or retired record kind'; END IF;
 RETURN NULL;
END $$;

INSERT INTO climbing.migrations(version) VALUES(22);
COMMIT;
