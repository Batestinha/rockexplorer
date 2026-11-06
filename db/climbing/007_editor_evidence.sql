BEGIN;
ALTER TABLE climbing.changes DROP CONSTRAINT changes_operation_check;
ALTER TABLE climbing.changes ADD CONSTRAINT changes_operation_check
 CHECK(operation IN('CREATE','CONTRIBUTE','EDIT','MERGE','OBSERVE','MEDIA'));
ALTER TABLE climbing.mutations ADD COLUMN authorization_decisions jsonb NOT NULL DEFAULT '[]'::jsonb
 CHECK(jsonb_typeof(authorization_decisions)='array');
ALTER TABLE climbing.mutations ADD COLUMN provider_evidence jsonb;
INSERT INTO climbing.migrations(version) VALUES(7);
COMMIT;
