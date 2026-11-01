CREATE TABLE rockexplorer.reviewed_boundaries (
  id uuid PRIMARY KEY,
  mutation_id uuid NOT NULL,
  boundary geometry(MultiPolygon, 4326) NOT NULL,
  source_sha256 text NOT NULL UNIQUE CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  request_sha256 text NOT NULL CHECK (request_sha256 ~ '^[a-f0-9]{64}$'),
  reviewed_by uuid NOT NULL,
  reviewed_at timestamptz NOT NULL,
  UNIQUE (reviewed_by, mutation_id),
  CHECK (ST_IsValid(boundary) AND NOT ST_IsEmpty(boundary))
);

CREATE TABLE rockexplorer.icnf_overlay_source_boundaries (
  release_id uuid NOT NULL REFERENCES rockexplorer.icnf_overlay_releases(id),
  snapshot_id uuid NOT NULL REFERENCES rockexplorer.source_snapshots(id),
  part integer NOT NULL,geometry public.geometry(Geometry,3857) NOT NULL,
  PRIMARY KEY(release_id,snapshot_id,part)
);
CREATE INDEX icnf_overlay_source_boundaries_spatial ON rockexplorer.icnf_overlay_source_boundaries USING gist(geometry);
CREATE TABLE rockexplorer.overlay_display_staging (
  release_id uuid NOT NULL DEFAULT current_setting('rockexplorer.display_build')::uuid REFERENCES rockexplorer.overlay_display_releases(id),
  category text NOT NULL,rock_type_ids text[] NOT NULL,scale integer NOT NULL,kind text NOT NULL,
  geometry public.geometry(Geometry,3857) NOT NULL
);
CREATE INDEX overlay_display_staging_spatial ON rockexplorer.overlay_display_staging USING gist(geometry);
CREATE INDEX overlay_display_staging_release ON rockexplorer.overlay_display_staging(release_id);
CREATE VIEW rockexplorer.overlay_display_build_input AS
  SELECT category,rock_type_ids,scale,kind,geometry FROM rockexplorer.overlay_display_staging
  WHERE release_id=current_setting('rockexplorer.display_build',true)::uuid WITH LOCAL CHECK OPTION;

CREATE TABLE rockexplorer.source_jobs(
 id uuid PRIMARY KEY,source_id uuid NOT NULL REFERENCES rockexplorer.geographic_sources(id),source_revision bigint NOT NULL,
 adapter jsonb NOT NULL,reason text NOT NULL CHECK(reason IN ('ON_DEMAND','SCHEDULED')),requested_by uuid,
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','RUNNING','COMPLETE','FAILED')),
 claim_token uuid,claim_until timestamptz,attempt integer NOT NULL DEFAULT 0,failure text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),completed_at timestamptz);
CREATE UNIQUE INDEX source_jobs_pending ON rockexplorer.source_jobs(source_id) WHERE state IN ('PENDING','RUNNING');
CREATE TABLE rockexplorer.source_staged_features(job_id uuid NOT NULL REFERENCES rockexplorer.source_jobs(id),claim_token uuid NOT NULL,
 ordinal integer NOT NULL,feature_key text NOT NULL,packet jsonb NOT NULL,PRIMARY KEY(job_id,ordinal),UNIQUE(job_id,feature_key));
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.reviewed_boundaries FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.reviewed_boundaries FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.icnf_overlay_source_boundaries FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.icnf_overlay_source_boundaries FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();
