BEGIN;
CREATE TABLE climbing.climb_deliveries (
  id uuid PRIMARY KEY,idempotency_key uuid NOT NULL UNIQUE,source_id uuid NOT NULL,
  climb_id text NOT NULL REFERENCES climbing.records(id),revision bigint NOT NULL CHECK(revision>0),revision_id uuid NOT NULL UNIQUE,
  payload_sha256 text NOT NULL CHECK(payload_sha256~'^[a-f0-9]{64}$'),payload jsonb NOT NULL,
  proof jsonb NOT NULL,receipt jsonb NOT NULL,received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(coalesce(payload->>'contract'='rocksuite.climb-delivery.v1' AND payload->>'schemaVersion'='1' AND NOT payload?'facts',false)),
  CHECK(coalesce(payload->>'idempotencyKey'=idempotency_key::text AND payload->>'sourceId'=source_id::text
    AND payload->>'climbId'=climb_id AND payload->>'revisionId'=revision_id::text AND payload->>'revision'=revision::text,false)),
  CHECK(coalesce(receipt->>'contract'='rocksuite.climb-receipt.v1' AND receipt->>'payloadSha256'=payload_sha256
    AND receipt->>'idempotencyKey'=idempotency_key::text AND receipt->>'revisionId'=revision_id::text,false)),
  UNIQUE(source_id,climb_id,revision)
);
CREATE TABLE climbing.climb_heads (
  source_id uuid NOT NULL,climb_id text NOT NULL REFERENCES climbing.records(id),revision bigint NOT NULL,
  revision_id uuid NOT NULL REFERENCES climbing.climb_deliveries(revision_id),
  operation text NOT NULL CHECK(operation IN('UPSERT','WITHDRAW')),context_ids text[] NOT NULL,PRIMARY KEY(source_id,climb_id)
);
CREATE TRIGGER climb_deliveries_immutable BEFORE UPDATE OR DELETE ON climbing.climb_deliveries
  FOR EACH ROW EXECUTE FUNCTION climbing.immutable_history();
CREATE TRIGGER climb_deliveries_no_truncate BEFORE TRUNCATE ON climbing.climb_deliveries
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.immutable_history();
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
  GRANT SELECT,INSERT ON climbing.climb_deliveries TO climbing_runtime;
  GRANT SELECT,INSERT,UPDATE,DELETE ON climbing.climb_heads TO climbing_runtime;
 END IF;
END $$;
ALTER TABLE climbing.changes DROP CONSTRAINT changes_operation_check;
ALTER TABLE climbing.changes ADD CONSTRAINT changes_operation_check CHECK(operation IN('CREATE','CONTRIBUTE','EDIT','MERGE','OBSERVE','MEDIA','GROUPING_POLICY','CLIMB_DELIVERY'));

-- A dead kind is a boulder, with exactly the same identity and associated work.
-- Only the current materialisation changes; signed source facts and audit history do not.
CREATE FUNCTION pg_temp.boulder_fields(value jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN value->>'kind'='LOW_CLIFF' THEN jsonb_set(value,'{kind}','"BOULDER"') ELSE value END
$$;
WITH revised AS (
 SELECT id,revision+1 revision,jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,
   '{record}',jsonb_set(pg_temp.boulder_fields(state->'record'),'{revision}',to_jsonb(revision+1))),
   '{corrections}',pg_temp.boulder_fields(state->'corrections')),
   '{derivations}',pg_temp.boulder_fields(coalesce(state->'derivations','{}'::jsonb))),
   '{contributions}',coalesce((SELECT jsonb_agg(jsonb_set(c,'{fields}',pg_temp.boulder_fields(c->'fields')) ORDER BY ord)
    FROM jsonb_array_elements(state->'contributions') WITH ORDINALITY claims(c,ord)),'[]'::jsonb)) state
 FROM climbing.records WHERE state#>>'{record,kind}'='LOW_CLIFF' OR state#>>'{corrections,kind}'='LOW_CLIFF' OR state#>>'{derivations,kind}'='LOW_CLIFF'
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(state->'contributions') c WHERE c#>>'{fields,kind}'='LOW_CLIFF')
), changed AS (
 UPDATE climbing.records r SET revision=n.revision,state=n.state,updated_at=clock_timestamp() FROM revised n WHERE n.id=r.id RETURNING r.*
) INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
 SELECT id,revision,'CONTRIBUTE','service:rockexplorer','migration:low-cliffs-become-boulders',
 '870b04a0-12ed-4d8b-8d3c-a6c1b352d135',state FROM changed;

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
    child.state#>>'{record,parentId}' IS DISTINCT FROM child.state#>>'{record,climb,sectorId}' OR
    child.state#>>'{record,parentId}' IS NOT NULL AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'SECTOR') OR
   child.state#>'{record,climb}' IS NULL AND (
    child.state#>>'{record,kind}'='ROUTE' AND coalesce(parent.state#>>'{record,kind}','') NOT IN('CLIFF','SECTOR') OR
    child.state#>>'{record,kind}'='PITCH' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'ROUTE')
  )) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid RockSuite ancestry or retired record kind'; END IF;
 RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION climbing.refresh_projection_references() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM climbing.projection_references WHERE record_id=NEW.id;
 INSERT INTO climbing.projection_references(record_id,target_id)
 SELECT NEW.id,value FROM (
  SELECT jsonb_array_elements_text(coalesce(NEW.state#>'{record,sectorIds}','[]'::jsonb)) value
  UNION SELECT jsonb_array_elements_text(media->'problemIds') FROM jsonb_array_elements(NEW.state#>'{record,media}') media
  UNION SELECT r->>'problemId' FROM jsonb_array_elements(NEW.state#>'{record,media}') media
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(media#>'{presentation,routes}','[]'::jsonb)) r
  UNION SELECT jsonb_array_elements_text(coalesce(NEW.state#>'{record,route,pitchIds}','[]'::jsonb))
  UNION SELECT NEW.state#>>'{record,route,variantOfId}'
  UNION SELECT value FROM jsonb_each_text(coalesce(NEW.state#>'{record,climb}','{}'::jsonb)) WHERE key IN('sectorId','areaId','regionId','rockId','routeId')
  UNION SELECT jsonb_array_elements_text(coalesce(NEW.state#>'{record,route,startSegmentIds}','[]'::jsonb))
  UNION SELECT jsonb_array_elements_text(coalesce(step->'segmentIds','[]'::jsonb))
    FROM jsonb_array_elements(coalesce(NEW.state#>'{record,route,descents}','[]'::jsonb)) descent
    CROSS JOIN LATERAL jsonb_array_elements(descent->'steps') step WHERE step->>'kind'='WALK'
 ) refs WHERE value IS NOT NULL;
 RETURN NEW;
END $$;
DROP TRIGGER records_projection_references_update ON climbing.records;
CREATE TRIGGER records_projection_references_update AFTER UPDATE OF state ON climbing.records
 FOR EACH ROW WHEN (
  OLD.state#>'{record,climb}' IS DISTINCT FROM NEW.state#>'{record,climb}' OR
  OLD.state#>'{record,sectorIds}' IS DISTINCT FROM NEW.state#>'{record,sectorIds}' OR
  OLD.state#>'{record,media}' IS DISTINCT FROM NEW.state#>'{record,media}' OR
  OLD.state#>'{record,route,pitchIds}' IS DISTINCT FROM NEW.state#>'{record,route,pitchIds}' OR
  OLD.state#>'{record,route,variantOfId}' IS DISTINCT FROM NEW.state#>'{record,route,variantOfId}' OR
  OLD.state#>'{record,route,startSegmentIds}' IS DISTINCT FROM NEW.state#>'{record,route,startSegmentIds}' OR
  OLD.state#>'{record,route,descents}' IS DISTINCT FROM NEW.state#>'{record,route,descents}')
 EXECUTE FUNCTION climbing.refresh_projection_references();

INSERT INTO climbing.migrations(version) VALUES(18);
COMMIT;
