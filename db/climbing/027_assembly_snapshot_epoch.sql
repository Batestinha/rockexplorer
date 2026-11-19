BEGIN;
-- Conditional assembly snapshots (2.7.0). The snapshot reads records, aliases and climb heads across the whole owner
-- (boundary containers, sibling closure, media). Every statement that writes one of those tables, by any path
-- (mutate, maintenance tools, migrations, direct SQL), bumps this transactional epoch, so a snapshot's ETag
-- changes whenever its inputs can have changed. A REPEATABLE READ reader sees the epoch committed with the data it
-- reads. Writers already serialize on the 'climbing:write' advisory lock; the single row adds no new ordering for them.
CREATE TABLE climbing.snapshot_epoch (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  epoch bigint NOT NULL DEFAULT 0 CHECK(epoch>=0)
);
INSERT INTO climbing.snapshot_epoch(singleton,epoch) VALUES(true,0);
CREATE FUNCTION climbing.bump_snapshot_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE climbing.snapshot_epoch SET epoch=epoch+1 WHERE singleton;
  RETURN NULL;
END $$;
CREATE TRIGGER snapshot_epoch_records AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON climbing.records
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.bump_snapshot_epoch();
CREATE TRIGGER snapshot_epoch_aliases AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON climbing.aliases
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.bump_snapshot_epoch();
CREATE TRIGGER snapshot_epoch_climb_heads AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON climbing.climb_heads
  FOR EACH STATEMENT EXECUTE FUNCTION climbing.bump_snapshot_epoch();
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
  GRANT SELECT,UPDATE ON climbing.snapshot_epoch TO climbing_runtime;
 END IF;
END $$;
INSERT INTO climbing.migrations(version) VALUES(27);
COMMIT;
