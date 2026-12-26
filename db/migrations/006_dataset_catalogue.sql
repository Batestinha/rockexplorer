-- The geographic dataset catalogue. Additive: nothing existing is altered, and published geography is untouched.
--
-- A region is configuration (coverage, coordinate systems, processing grid, providers, detectors). A dataset belongs to
-- a region and has immutable editions; an edition names the exact files, decisions and coverage that processing binds
-- to. Registrations are the working state of the administration wizard and are the only mutable rows besides the
-- dataset's own state.

CREATE TABLE rockexplorer.regional_configurations(
  region_id text NOT NULL CHECK(region_id ~ '^[a-z][a-z0-9-]{0,62}[a-z0-9]$'),
  revision text NOT NULL CHECK(length(revision) BETWEEN 1 AND 120),
  sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
  configuration jsonb NOT NULL,
  coverage public.geometry(MultiPolygon,4326) NOT NULL CHECK(ST_IsValid(coverage) AND NOT ST_IsEmpty(coverage)),
  grid_crs text NOT NULL,
  grid_cell_metres integer NOT NULL CHECK(grid_cell_metres BETWEEN 16 AND 100000),
  installed_by uuid NOT NULL,
  installed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(region_id,revision)
);
-- Which revision a region runs on. Append-only: the newest row for a region decides, so history is the audit trail.
CREATE TABLE rockexplorer.regional_activations(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  region_id text NOT NULL,
  revision text NOT NULL,
  state text NOT NULL CHECK(state IN ('ACTIVE','RETIRED')),
  actor_user_id uuid NOT NULL,
  mutation_id uuid NOT NULL,
  activated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(region_id,revision) REFERENCES rockexplorer.regional_configurations(region_id,revision),
  UNIQUE(actor_user_id,mutation_id)
);
CREATE INDEX regional_activations_current ON rockexplorer.regional_activations(region_id,id DESC);
CREATE VIEW rockexplorer.active_regions AS
  SELECT DISTINCT ON (activation.region_id) configuration.region_id,configuration.revision,configuration.sha256,configuration.configuration,
    configuration.coverage,configuration.grid_crs,configuration.grid_cell_metres,activation.state,activation.activated_at
  FROM rockexplorer.regional_activations activation
  JOIN rockexplorer.regional_configurations configuration USING(region_id,revision)
  ORDER BY activation.region_id,activation.id DESC;

CREATE TABLE rockexplorer.catalogue_datasets(
  id uuid PRIMARY KEY,
  region_id text NOT NULL,
  key text NOT NULL CHECK(key ~ '^[a-z][a-z0-9-]{0,62}[a-z0-9]$'),
  kind text NOT NULL CHECK(kind IN ('POINT_CLOUD','ELEVATION','IMAGERY','GEOLOGY','FEATURES','LEADS')),
  title text NOT NULL CHECK(length(title) BETWEEN 1 AND 240),
  state text NOT NULL DEFAULT 'ACTIVE' CHECK(state IN ('ACTIVE','PAUSED','RETIRED')),
  active_edition_id uuid,
  detectors text[] NOT NULL DEFAULT '{}',
  revision bigint NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(region_id,key)
);
CREATE TABLE rockexplorer.catalogue_editions(
  id uuid PRIMARY KEY,
  dataset_id uuid NOT NULL REFERENCES rockexplorer.catalogue_datasets(id),
  sequence integer NOT NULL CHECK(sequence>0),
  region_revision text NOT NULL,
  content_sha256 text NOT NULL CHECK(content_sha256 ~ '^[a-f0-9]{64}$'),
  edition jsonb NOT NULL,
  coverage public.geometry(MultiPolygon,4326) CHECK(coverage IS NULL OR ST_IsValid(coverage)),
  processing_eligible boolean NOT NULL,
  feature_count bigint CHECK(feature_count IS NULL OR feature_count>=0),
  supersedes uuid REFERENCES rockexplorer.catalogue_editions(id),
  mutation_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(dataset_id,sequence),
  -- The same content registered twice is the same edition, not a second one.
  UNIQUE(dataset_id,content_sha256),
  UNIQUE(created_by,mutation_id)
);
ALTER TABLE rockexplorer.catalogue_datasets ADD CONSTRAINT catalogue_datasets_active_edition
  FOREIGN KEY(active_edition_id) REFERENCES rockexplorer.catalogue_editions(id);
CREATE INDEX catalogue_editions_coverage ON rockexplorer.catalogue_editions USING gist(coverage);

-- Files and features are written before the edition row that describes them (an edition is immutable, so it is
-- written once, complete); their references are checked when the transaction commits.
CREATE TABLE rockexplorer.catalogue_edition_files(
  edition_id uuid NOT NULL REFERENCES rockexplorer.catalogue_editions(id) DEFERRABLE INITIALLY DEFERRED,
  ordinal integer NOT NULL CHECK(ordinal>=0),
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 400),
  byte_size bigint NOT NULL CHECK(byte_size>=0),
  sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
  storage text NOT NULL CHECK(storage IN ('UPLOAD','MOUNT','REMOTE')),
  -- An upload's stored name, a path inside a mount, or a remote address. Never an absolute host path.
  location text NOT NULL CHECK(length(location) BETWEEN 1 AND 2000 AND location !~ '^/'),
  -- Where this file's data is on the ground, for finding the files a processing cell needs.
  footprint public.geometry(Polygon,4326),
  PRIMARY KEY(edition_id,ordinal)
);
CREATE INDEX catalogue_edition_files_footprint ON rockexplorer.catalogue_edition_files USING gist(footprint);

-- Features read from a vector edition, already in longitude and latitude and classified by the edition's mapping.
CREATE TABLE rockexplorer.catalogue_features(
  edition_id uuid NOT NULL REFERENCES rockexplorer.catalogue_editions(id) DEFERRABLE INITIALLY DEFERRED,
  ordinal integer NOT NULL CHECK(ordinal>=0),
  -- The source's own durable identifier when it has one; otherwise a hash of the feature's content.
  source_key text NOT NULL CHECK(length(source_key) BETWEEN 1 AND 300),
  class text NOT NULL,
  suitability text CHECK(suitability IS NULL OR suitability IN ('FAVOURABLE','NEUTRAL','UNFAVOURABLE','UNKNOWN')),
  name text CHECK(name IS NULL OR length(name)<=400),
  properties jsonb NOT NULL DEFAULT '{}',
  geometry public.geometry(Geometry,4326) NOT NULL CHECK(NOT ST_IsEmpty(geometry)),
  PRIMARY KEY(edition_id,ordinal),
  UNIQUE(edition_id,source_key)
);
CREATE INDEX catalogue_features_spatial ON rockexplorer.catalogue_features USING gist(geometry);
CREATE INDEX catalogue_features_class ON rockexplorer.catalogue_features(edition_id,class);

CREATE TABLE rockexplorer.catalogue_uploads(
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 400 AND name !~ '[/\\]'),
  byte_size bigint NOT NULL CHECK(byte_size>=0),
  sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
  -- Files that belong together (a shapefile and its sidecars, or many tiles) share a group.
  group_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'STORED' CHECK(state IN ('STORED','IN_EDITION','DISCARDED')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX catalogue_uploads_group ON rockexplorer.catalogue_uploads(group_id);

CREATE TABLE rockexplorer.catalogue_registrations(
  id uuid PRIMARY KEY,
  region_id text NOT NULL,
  state text NOT NULL DEFAULT 'INSPECTED' CHECK(state IN ('INSPECTED','ACTIVATED','ABANDONED')),
  kind text NOT NULL CHECK(kind IN ('POINT_CLOUD','ELEVATION','IMAGERY','GEOLOGY','FEATURES','LEADS')),
  format text NOT NULL,
  access jsonb NOT NULL,
  inspection jsonb NOT NULL,
  declaration jsonb,
  edition_id uuid REFERENCES rockexplorer.catalogue_editions(id),
  revision bigint NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX catalogue_registrations_open ON rockexplorer.catalogue_registrations(region_id,updated_at DESC) WHERE state='INSPECTED';

-- Every change of a dataset's state: activation of an edition, pause, resume, retirement, detector selection.
CREATE TABLE rockexplorer.catalogue_dataset_events(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dataset_id uuid NOT NULL REFERENCES rockexplorer.catalogue_datasets(id),
  edition_id uuid REFERENCES rockexplorer.catalogue_editions(id),
  action text NOT NULL CHECK(action IN ('EDITION_ACTIVATED','PAUSED','RESUMED','RETIRED','DETECTORS_CHANGED')),
  detectors text[] NOT NULL DEFAULT '{}',
  actor_user_id uuid NOT NULL,
  mutation_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(actor_user_id,mutation_id)
);

CREATE FUNCTION rockexplorer.immutable_catalogue_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Dataset catalogue history is immutable' USING ERRCODE='integrity_constraint_violation'; END $$;
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['regional_configurations','regional_activations','catalogue_editions','catalogue_edition_files','catalogue_features','catalogue_dataset_events'] LOOP
    EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.%I FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_catalogue_record()',name);
    EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.%I FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_catalogue_record()',name);
  END LOOP;
END $$;

-- The API role exists only where the service roles were bootstrapped; fresh installations grant from the roles command.
DO $$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='rockexplorer_api') THEN
    GRANT SELECT ON rockexplorer.regional_configurations,rockexplorer.regional_activations,rockexplorer.active_regions,rockexplorer.catalogue_datasets,
      rockexplorer.catalogue_editions,rockexplorer.catalogue_edition_files,rockexplorer.catalogue_features,rockexplorer.catalogue_uploads,
      rockexplorer.catalogue_registrations,rockexplorer.catalogue_dataset_events TO rockexplorer_api;
    GRANT INSERT ON rockexplorer.regional_configurations,rockexplorer.regional_activations,rockexplorer.catalogue_editions,rockexplorer.catalogue_edition_files,
      rockexplorer.catalogue_features,rockexplorer.catalogue_dataset_events TO rockexplorer_api;
    GRANT INSERT,UPDATE ON rockexplorer.catalogue_datasets,rockexplorer.catalogue_uploads,rockexplorer.catalogue_registrations TO rockexplorer_api;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='rockexplorer_worker') THEN
    GRANT SELECT ON rockexplorer.regional_configurations,rockexplorer.regional_activations,rockexplorer.active_regions,rockexplorer.catalogue_datasets,
      rockexplorer.catalogue_editions,rockexplorer.catalogue_edition_files,rockexplorer.catalogue_features,rockexplorer.catalogue_dataset_events TO rockexplorer_worker;
  END IF;
END $$;
