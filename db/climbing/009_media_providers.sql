BEGIN;
CREATE TABLE climbing.media_provider_cursors (
  provider text PRIMARY KEY CHECK(provider IN ('ROCKDEV','ROCKINGEST','CATALOG')),
  through bigint NOT NULL DEFAULT 0 CHECK(through>=0),
  refreshed_at timestamptz
);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN
  GRANT SELECT,INSERT,UPDATE ON climbing.media_provider_cursors TO climbing_runtime;
 END IF;
END $$;
INSERT INTO climbing.migrations(version) VALUES(9);
COMMIT;
