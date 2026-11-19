BEGIN;
-- Conditional assembly snapshots (2.7.0). The snapshot reads records (media, provider media and publications live
-- in record state), aliases and climb heads across the whole owner. Any write to them, by any path (mutate,
-- maintenance tools, migrations, direct SQL), moves this transactional epoch, so a snapshot's ETag changes whenever
-- its inputs can have changed. A REPEATABLE READ reader sees the epoch committed with the data it reads.
-- The bump is a row trigger deferred to commit and applied once per transaction: the epoch row is the last lock a
-- writer takes and is held only while it commits, so it cannot close a deadlock cycle with the 'climbing:write'
-- advisory lock or record row locks. TRUNCATE (statement-only) bumps immediately.
CREATE TABLE climbing.snapshot_epoch (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  epoch bigint NOT NULL DEFAULT 0 CHECK(epoch>=0),
  last_txid bigint
);
INSERT INTO climbing.snapshot_epoch(singleton,epoch) VALUES(true,0);
CREATE FUNCTION climbing.bump_snapshot_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE climbing.snapshot_epoch SET epoch=epoch+1,last_txid=txid_current()
    WHERE singleton AND last_txid IS DISTINCT FROM txid_current();
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER snapshot_epoch_records AFTER INSERT OR UPDATE OR DELETE ON climbing.records
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION climbing.bump_snapshot_epoch();
CREATE CONSTRAINT TRIGGER snapshot_epoch_aliases AFTER INSERT OR UPDATE OR DELETE ON climbing.aliases
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION climbing.bump_snapshot_epoch();
CREATE CONSTRAINT TRIGGER snapshot_epoch_climb_heads AFTER INSERT OR UPDATE OR DELETE ON climbing.climb_heads
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION climbing.bump_snapshot_epoch();
CREATE TRIGGER snapshot_epoch_records_truncate AFTER TRUNCATE ON climbing.records FOR EACH STATEMENT EXECUTE FUNCTION climbing.bump_snapshot_epoch();
CREATE TRIGGER snapshot_epoch_aliases_truncate AFTER TRUNCATE ON climbing.aliases FOR EACH STATEMENT EXECUTE FUNCTION climbing.bump_snapshot_epoch();
CREATE TRIGGER snapshot_epoch_climb_heads_truncate AFTER TRUNCATE ON climbing.climb_heads FOR EACH STATEMENT EXECUTE FUNCTION climbing.bump_snapshot_epoch();
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
  GRANT SELECT,UPDATE ON climbing.snapshot_epoch TO climbing_runtime;
 END IF;
END $$;
INSERT INTO climbing.migrations(version) VALUES(27);
COMMIT;
