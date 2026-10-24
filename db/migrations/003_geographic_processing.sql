CREATE TABLE rockexplorer.dataset_refresh_schedules (
  key text PRIMARY KEY CHECK(key ~ '^[a-z][a-z0-9.-]{0,119}$'),
  title text NOT NULL,interval_days integer NOT NULL CHECK(interval_days BETWEEN 1 AND 3650),
  enabled boolean NOT NULL DEFAULT true,next_check_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_checked_at timestamptz,source_published_at text,observed_fingerprint text,
  state text NOT NULL DEFAULT 'DUE' CHECK(state IN ('CURRENT','DUE','CHECKING','QUEUED','BUILDING','READY','PUBLISHING','DEFERRED','FAILED')),
  failure text,deferred_reason text,claim_token uuid,claim_until timestamptz,
  requested_generation bigint NOT NULL DEFAULT 0,claimed_generation bigint,
  active_version_id uuid,last_imported_at timestamptz
);
CREATE TABLE rockexplorer.dataset_refresh_checks (
  id uuid PRIMARY KEY,key text NOT NULL REFERENCES rockexplorer.dataset_refresh_schedules(key),
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  outcome text NOT NULL CHECK(outcome IN ('CHANGED','UNCHANGED','FAILED','DEFERRED')),
  fingerprint text CHECK(fingerprint ~ '^[a-f0-9]{64}$'),source_published_at text,
  evidence jsonb NOT NULL,failure text
);
CREATE INDEX dataset_refresh_checks_latest ON rockexplorer.dataset_refresh_checks(key,checked_at DESC);
CREATE TABLE rockexplorer.dataset_refresh_versions (
  id uuid PRIMARY KEY,key text NOT NULL REFERENCES rockexplorer.dataset_refresh_schedules(key),
  check_id uuid NOT NULL REFERENCES rockexplorer.dataset_refresh_checks(id),fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
  source_published_at text,evidence jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(key,fingerprint)
);
ALTER TABLE rockexplorer.dataset_refresh_schedules ADD FOREIGN KEY(active_version_id) REFERENCES rockexplorer.dataset_refresh_versions(id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE rockexplorer.dataset_refresh_jobs (
  version_id uuid PRIMARY KEY REFERENCES rockexplorer.dataset_refresh_versions(id),
  state text NOT NULL DEFAULT 'QUEUED' CHECK(state IN ('QUEUED','BUILDING','READY','PUBLISHING','PUBLISHED','DEFERRED','FAILED','SUPERSEDED')),
  stage text NOT NULL DEFAULT 'acquire',checkpoint jsonb NOT NULL DEFAULT '{}',
  retry_at timestamptz NOT NULL DEFAULT clock_timestamp(),claim_token uuid,claim_until timestamptz,
  attempt integer NOT NULL DEFAULT 0,failure text,deferred_reason text,updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX dataset_refresh_jobs_due ON rockexplorer.dataset_refresh_jobs(retry_at) WHERE state NOT IN ('PUBLISHED','SUPERSEDED');
CREATE TABLE rockexplorer.dataset_refresh_publications (
  id uuid PRIMARY KEY,version_id uuid NOT NULL REFERENCES rockexplorer.dataset_refresh_versions(id),
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  action text NOT NULL CHECK(action IN ('PUBLISH','ROLLBACK')),previous_version_id uuid REFERENCES rockexplorer.dataset_refresh_versions(id),
  receipt jsonb NOT NULL
);
CREATE TABLE rockexplorer.dataset_refresh_requests (
  id uuid PRIMARY KEY,key text NOT NULL,actor_user_id uuid NOT NULL,requested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE rockexplorer.land_data_checks (
 id uuid PRIMARY KEY,source_key text NOT NULL REFERENCES rockexplorer.land_data_sources(key),
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),outcome text NOT NULL CHECK(outcome IN ('CHANGED','UNCHANGED','FAILED')),
 descriptor jsonb,fingerprint text,failure text
);
CREATE TABLE rockexplorer.approach_network_releases(
 release_id text PRIMARY KEY CHECK(length(release_id) BETWEEN 1 AND 240),
 manifest_sha256 text NOT NULL UNIQUE CHECK(manifest_sha256 ~ '^[a-f0-9]{64}$'),manifest jsonb NOT NULL,
 published_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE rockexplorer.navigation_runtime_state(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 network_release_id text REFERENCES rockexplorer.approach_network_releases(release_id));
INSERT INTO rockexplorer.navigation_runtime_state(singleton) VALUES(true);
CREATE TABLE rockexplorer.audit_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,actor_user_id uuid NOT NULL,
 actor_service text NOT NULL,action text NOT NULL,target_type text NOT NULL,target_id text NOT NULL,detail jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE rockexplorer.discovery_exclusion_features (
  snapshot_id text NOT NULL REFERENCES rockexplorer.geographic_search_snapshots(snapshot_id), feature_id text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('BUILDING','PAVED_AREA','ROAD_SURFACE','ARTIFICIAL_STRUCTURE','SETTLEMENT','WATER')),
  geometry public.geometry(MultiPolygon,4326) NOT NULL, properties jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY(snapshot_id,feature_id), CHECK(public.ST_IsValid(geometry) AND NOT public.ST_IsEmpty(geometry))
);
CREATE INDEX discovery_exclusion_location ON rockexplorer.discovery_exclusion_features USING gist(geometry);

-- Durable operator-only staging. Published geographic evidence stays immutable.
CREATE TABLE rockexplorer.geographic_import_entries (
  LIKE rockexplorer.geographic_search_entries INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
  PRIMARY KEY(snapshot_id,feature_id),
  FOREIGN KEY(snapshot_id) REFERENCES rockexplorer.geographic_search_snapshots(snapshot_id)
);
CREATE INDEX geographic_import_localities ON rockexplorer.geographic_import_entries USING gist(location)
  WHERE category IN ('city','town','village','hamlet');
CREATE TABLE rockexplorer.geographic_import_exclusions (
  LIKE rockexplorer.discovery_exclusion_features INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
  PRIMARY KEY(snapshot_id,feature_id),
  FOREIGN KEY(snapshot_id) REFERENCES rockexplorer.geographic_search_snapshots(snapshot_id)
);
-- No API or worker grants: only the one-time database owner importer uses these.
REVOKE ALL ON rockexplorer.geographic_import_entries,rockexplorer.geographic_import_exclusions FROM PUBLIC;
CREATE TABLE rockexplorer.discovery_water_snapshots (
  snapshot_id text PRIMARY KEY REFERENCES rockexplorer.geographic_search_snapshots(snapshot_id),
  source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
  receipt jsonb NOT NULL CHECK((receipt->>'contract'='topomare.rockdev.osm-geographic-extraction.v6'
    AND receipt->'counts'->>'invalidWaterGeometry'='0' AND receipt->'counts' ? 'waterAreas') IS TRUE),
  territories text[] NOT NULL,verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.dataset_refresh_checks FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.dataset_refresh_checks FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.dataset_refresh_versions FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.dataset_refresh_versions FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.dataset_refresh_publications FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.dataset_refresh_publications FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.dataset_refresh_requests FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.dataset_refresh_requests FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.land_data_checks FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.land_data_checks FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.approach_network_releases FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.approach_network_releases FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.audit_events FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.audit_events FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.discovery_exclusion_features FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.discovery_exclusion_features FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.discovery_water_snapshots FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.discovery_water_snapshots FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();
