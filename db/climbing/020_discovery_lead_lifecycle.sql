BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0));
-- Only current projections change. Source ledgers, originals, media and immutable history remain intact.
WITH changed AS (
 UPDATE climbing.records SET revision=revision+1,updated_at=clock_timestamp(),
  state=jsonb_set(jsonb_set(jsonb_set(state,'{record,stage}','"ARCHIVED"'),
    '{record,revision}',to_jsonb(revision+1)),'{corrections}',coalesce(state->'corrections','{}')||'{"stage":"ARCHIVED"}'::jsonb)
 WHERE state#>>'{record,stage}'='BUSTED' AND state#>>'{record,kind}'<>'SEARCH_AREA'
 RETURNING id,revision,state
)
INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
SELECT id,revision,'EDIT','service:rockexplorer:lead-lifecycle','user:lead-lifecycle-20261114',
 '2fd95881-dde1-4f90-b9bd-7bc1a0a524ad'::uuid,state FROM changed;
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE climbing.records ADD CONSTRAINT busted_only_search_areas
 CHECK(state#>>'{record,stage}'<>'BUSTED' OR state#>>'{record,kind}'='SEARCH_AREA');
INSERT INTO climbing.migrations(version) VALUES(20);
COMMIT;
