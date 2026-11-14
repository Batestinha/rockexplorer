BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0));
-- Change only current Potential projections. Keep original source contributions and immutable
-- history byte-for-byte; their retained stages are decoded by the historical-state reader.
-- Do not invent a human stage override for an imported place, or freeze later source development.
WITH changed AS (
 UPDATE climbing.records SET revision=revision+1,updated_at=clock_timestamp(),state=
  jsonb_set(jsonb_set(
    CASE WHEN state#>>'{corrections,stage}'='POTENTIAL_UNVISITED'
      THEN jsonb_set(state,'{corrections,stage}','"DEVELOPMENT_STARTED"') ELSE state END,
    '{record,stage}','"DEVELOPMENT_STARTED"'),'{record,revision}',to_jsonb(revision+1))
 WHERE state#>>'{record,stage}'='POTENTIAL_UNVISITED'
 RETURNING id,revision,state
)
INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
SELECT id,revision,'EDIT','service:rockexplorer:retire-potential','user:retire-potential-20261114',
 'ec02cc46-1e04-4e0e-8253-c6c9be84a17c'::uuid,state FROM changed;
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE climbing.records ADD CONSTRAINT no_potential_stage
 CHECK(state#>>'{record,stage}'<>'POTENTIAL_UNVISITED');
INSERT INTO climbing.migrations(version) VALUES(21);
COMMIT;
