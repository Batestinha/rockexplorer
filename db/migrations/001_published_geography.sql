-- Rockexplorer-owned published geographic state. No foreign application schemas or credentials.

CREATE SCHEMA IF NOT EXISTS rockexplorer;

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE FUNCTION rockexplorer.normalize_search_text(input text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path=pg_catalog AS $$
 SELECT trim(regexp_replace(regexp_replace(regexp_replace(lower(normalize(input,NFKD)), U&'[\0300-\036f]', '', 'g'), '[^[:alnum:]]+', ' ', 'g'), '\s+', ' ', 'g'))
$$;

CREATE TABLE rockexplorer.geographic_search_snapshots (
  snapshot_id text PRIMARY KEY CHECK(length(snapshot_id) BETWEEN 1 AND 255),
  source_url text NOT NULL, source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
  snapshot_at timestamptz NOT NULL, license text NOT NULL, attribution text NOT NULL,
  coverage jsonb NOT NULL, entry_count integer NOT NULL CHECK(entry_count>=0),
  active boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX geographic_search_one_active ON rockexplorer.geographic_search_snapshots(active) WHERE active;

CREATE TABLE rockexplorer.geographic_search_entries (
  snapshot_id text NOT NULL REFERENCES rockexplorer.geographic_search_snapshots(snapshot_id),
  feature_id text NOT NULL CHECK(length(feature_id) BETWEEN 1 AND 255), name text NOT NULL,
  normalized_name text NOT NULL, aliases text[] NOT NULL DEFAULT '{}', search_text text NOT NULL,
  category text NOT NULL, locality text, territory text NOT NULL,
  location public.geometry(Point,4326) NOT NULL, bounds jsonb, importance real NOT NULL DEFAULT 0,
  properties jsonb NOT NULL DEFAULT '{}', PRIMARY KEY(snapshot_id,feature_id)
);

CREATE INDEX geographic_search_text_gin ON rockexplorer.geographic_search_entries USING gin(search_text public.gin_trgm_ops);

CREATE INDEX geographic_search_name ON rockexplorer.geographic_search_entries(snapshot_id,normalized_name);

CREATE INDEX geographic_search_location ON rockexplorer.geographic_search_entries USING gist(location);

CREATE INDEX geographic_search_localities ON rockexplorer.geographic_search_entries USING gist(location) WHERE category IN ('city','town','village','hamlet');

CREATE TABLE rockexplorer.imagery_source_manifests (
  manifest_sha256 text PRIMARY KEY CHECK(manifest_sha256 ~ '^[a-f0-9]{64}$'), source_id text NOT NULL,
  source_version text NOT NULL, modality text NOT NULL CHECK(modality IN ('LIDAR','VISUAL')),
  territory text NOT NULL, manifest jsonb NOT NULL,
  geography public.geometry(Polygon,4326) NOT NULL, created_by uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(source_id,source_version,modality)
);

CREATE INDEX discovery_source_location ON rockexplorer.imagery_source_manifests USING gist(geography);

CREATE INDEX scanning_sources_geometry ON rockexplorer.imagery_source_manifests USING gist(geography);

CREATE TABLE rockexplorer.imagery_publications (
  revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id uuid NOT NULL UNIQUE ,
  scan_job_id uuid NOT NULL ,
  source_sha256 text NOT NULL REFERENCES rockexplorer.imagery_source_manifests(manifest_sha256),
  modality text NOT NULL CHECK(modality IN ('LIDAR','VISUAL')),
  native_crs integer NOT NULL CHECK(native_crs IN (3763,5014,5015,5016)),
  cell_x integer NOT NULL, cell_y integer NOT NULL,
  native_resolution double precision NOT NULL CHECK(native_resolution>0),
  valid_core_pixels bigint NOT NULL CHECK(valid_core_pixels>=0),
  total_core_pixels bigint NOT NULL CHECK(total_core_pixels>0 AND valid_core_pixels<=total_core_pixels),
  geography geometry(MultiPolygon,4326) NOT NULL,
  receipt jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(ST_IsValid(geography) AND NOT ST_IsEmpty(geography))
);

CREATE INDEX discovery_map_publication_location ON rockexplorer.imagery_publications USING gist(geography);

CREATE INDEX discovery_map_publication_cell ON rockexplorer.imagery_publications(native_crs,cell_x,cell_y,modality,revision DESC);

CREATE INDEX discovery_map_publication_source ON rockexplorer.imagery_publications(source_sha256,revision DESC);

CREATE TABLE rockexplorer.imagery_overview_publications(
 revision bigint PRIMARY KEY DEFAULT nextval('rockexplorer.imagery_publications_revision_seq'),
 parent_revision bigint NOT NULL UNIQUE REFERENCES rockexplorer.imagery_publications(revision),
 job_id uuid NOT NULL UNIQUE ,
 receipt jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE rockexplorer.lneg_raster_releases (
  id uuid PRIMARY KEY,revision bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  manifest_sha256 text NOT NULL UNIQUE CHECK(manifest_sha256 ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE rockexplorer.lneg_raster_maps (
  release_id uuid NOT NULL REFERENCES rockexplorer.lneg_raster_releases(id),id text NOT NULL,
  scale_denominator integer NOT NULL CHECK(scale_denominator IN (50000,200000,1000000)),
  metadata jsonb NOT NULL,originals jsonb NOT NULL,printed_legends jsonb NOT NULL,tiles jsonb NOT NULL,
  footprint public.geometry(MultiPolygon,4326) NOT NULL,alignment_error_metres double precision NOT NULL,
  PRIMARY KEY(release_id,id),CHECK(public.ST_IsValid(footprint) AND NOT public.ST_IsEmpty(footprint)),
  CHECK(alignment_error_metres>=0 AND alignment_error_metres<=500)
);

CREATE INDEX lneg_raster_maps_footprint ON rockexplorer.lneg_raster_maps USING gist(footprint);

CREATE TABLE rockexplorer.lneg_raster_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  release_id uuid REFERENCES rockexplorer.lneg_raster_releases(id),activated_at timestamptz
);

CREATE TABLE rockexplorer.geology_data_releases (
 id uuid PRIMARY KEY,
 revision bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 manifest_sha256 text NOT NULL UNIQUE CHECK(manifest_sha256 ~ '^[a-f0-9]{64}$'),
 manifest jsonb NOT NULL,
 retained_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE rockexplorer.geology_data_activations (
 sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 release_id uuid NOT NULL REFERENCES rockexplorer.geology_data_releases(id) ON DELETE RESTRICT,
 activated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE rockexplorer.map_appearance_revisions (
 revision integer PRIMARY KEY CHECK(revision>0),
 region_color text NOT NULL CHECK(region_color ~ '^#[0-9A-F]{6}$'),
 area_color text NOT NULL CHECK(area_color ~ '^#[0-9A-F]{6}$'),
 sector_color text NOT NULL CHECK(sector_color ~ '^#[0-9A-F]{6}$'),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor_user_id uuid,
 mutation_id uuid,
 request_sha256 text CHECK(request_sha256 ~ '^[0-9a-f]{64}$'),
 UNIQUE(actor_user_id,mutation_id),
 CHECK((revision=1 AND actor_user_id IS NULL AND mutation_id IS NULL AND request_sha256 IS NULL)
   OR (revision>1 AND actor_user_id IS NOT NULL AND mutation_id IS NOT NULL AND request_sha256 IS NOT NULL))
);

CREATE TABLE rockexplorer.land_data_releases (
  id uuid PRIMARY KEY,source_key text NOT NULL CHECK(source_key IN ('cos2025','ifap-baldios2025','dgt-cadastro')),
  manifest jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE rockexplorer.land_data_sources (
  key text PRIMARY KEY CHECK(key IN ('cos2025','ifap-baldios2025','dgt-cadastro')),enabled boolean NOT NULL DEFAULT true,
  active_release_id uuid REFERENCES rockexplorer.land_data_releases(id),
  state text NOT NULL CHECK(state IN ('PENDING','BUILDING','READY','FAILED')),
  failure text,next_refresh_at timestamptz,claim_token uuid,claim_until timestamptz,
  attempt_started_at timestamptz,reserved_bytes bigint NOT NULL DEFAULT 0,dataset_key text,last_checked_at timestamptz,source_descriptor jsonb,source_fingerprint text,refresh_deferred_reason text,refresh_deferred_until timestamptz,requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),requested_by uuid NOT NULL
);

CREATE TABLE rockexplorer.geographic_sources (
  id uuid PRIMARY KEY,key text NOT NULL UNIQUE,label text NOT NULL,
  adapter_key text NOT NULL,adapter_kind text NOT NULL CHECK(adapter_kind IN ('STRUCTURED_FILE','LIVE_SERVICE')),
  adapter_config jsonb NOT NULL DEFAULT '{}',refresh_days integer NOT NULL DEFAULT 30 CHECK(refresh_days BETWEEN 1 AND 3650),
  enabled boolean NOT NULL DEFAULT true,revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
  active_snapshot_id uuid,last_complete_at timestamptz,next_refresh_at timestamptz,
  created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(key~'^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$'),CHECK(length(label) BETWEEN 1 AND 200),
  CHECK(jsonb_typeof(adapter_config)='object')
);

CREATE TABLE rockexplorer.source_snapshots (
  id uuid PRIMARY KEY,source_id uuid NOT NULL REFERENCES rockexplorer.geographic_sources(id),
  state text NOT NULL CHECK(state IN ('PENDING','COMPLETE','FAILED')),reason text NOT NULL CHECK(reason IN ('ON_DEMAND','SCHEDULED')),
  acquired_at timestamptz NOT NULL,completed_at timestamptz,sha256 text,source_version text,feature_count bigint NOT NULL DEFAULT 0,
  failure text,requested_by uuid,source_revision bigint,adapter jsonb,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK((state='PENDING' AND completed_at IS NULL AND sha256 IS NULL AND failure IS NULL)
    OR (state='COMPLETE' AND completed_at IS NOT NULL AND sha256~'^[a-f0-9]{64}$' AND failure IS NULL)
    OR (state='FAILED' AND completed_at IS NOT NULL AND sha256 IS NULL AND length(failure)>0)),
  CHECK(feature_count>=0)
);

CREATE INDEX source_snapshots_source ON rockexplorer.source_snapshots(source_id,created_at DESC,id);

CREATE UNIQUE INDEX scanning_source_one_pending_refresh ON rockexplorer.source_snapshots(source_id) WHERE state='PENDING';

CREATE TABLE rockexplorer.source_features (
  snapshot_id uuid NOT NULL REFERENCES rockexplorer.source_snapshots(id),feature_key text NOT NULL,name text NOT NULL,
  properties jsonb NOT NULL DEFAULT '{}',geometry public.geometry(Geometry,4326) NOT NULL,
  PRIMARY KEY(snapshot_id,feature_key),CHECK(length(feature_key) BETWEEN 1 AND 500),CHECK(length(name) BETWEEN 1 AND 500),
  CHECK(jsonb_typeof(properties)='object'),CHECK(NOT ST_IsEmpty(geometry))
);

CREATE INDEX source_features_geometry ON rockexplorer.source_features USING gist(geometry);

CREATE TABLE rockexplorer.source_publication_policies (
  source_id uuid PRIMARY KEY REFERENCES rockexplorer.geographic_sources(id),
  definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'),
  manifest_version integer NOT NULL CHECK(manifest_version>0),
  publication_allowed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE rockexplorer.icnf_terrestrial_masks (
  id uuid PRIMARY KEY,
  land_release_id uuid NOT NULL REFERENCES rockexplorer.land_data_releases(id),
  boundary_id uuid NOT NULL ,
  manifest jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(land_release_id,boundary_id)
);

CREATE TABLE rockexplorer.icnf_terrestrial_mask_parts (
  mask_id uuid NOT NULL REFERENCES rockexplorer.icnf_terrestrial_masks(id),
  kind text NOT NULL CHECK(kind IN ('land','water')),part integer NOT NULL,
  geometry public.geometry(Geometry,3857) NOT NULL,
  PRIMARY KEY(mask_id,kind,part)
);

CREATE INDEX icnf_terrestrial_mask_spatial ON rockexplorer.icnf_terrestrial_mask_parts USING gist(geometry);

CREATE TABLE rockexplorer.icnf_overlay_releases (
  id uuid PRIMARY KEY, fingerprint text NOT NULL UNIQUE CHECK(fingerprint~'^[a-f0-9]{64}$'),
  processing_version integer NOT NULL CHECK(processing_version IN (1,2)), sources jsonb NOT NULL,terrestrial_mask_id uuid REFERENCES rockexplorer.icnf_terrestrial_masks(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE rockexplorer.icnf_overlay_activation (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  release_id uuid REFERENCES rockexplorer.icnf_overlay_releases(id),
  failure text, attempted_at timestamptz
);

CREATE TABLE rockexplorer.overlay_display_releases (
  id uuid PRIMARY KEY,layer_id uuid NOT NULL,fingerprint text NOT NULL UNIQUE CHECK(fingerprint~'^[a-f0-9]{64}$'),
  processing_version integer NOT NULL CHECK(processing_version=1),
  descriptor jsonb NOT NULL,source_bindings jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE rockexplorer.overlay_display_parts (
  release_id uuid NOT NULL REFERENCES rockexplorer.overlay_display_releases(id),
  part bigint GENERATED ALWAYS AS IDENTITY,zoom_band smallint NOT NULL CHECK(zoom_band IN (0,5,8,11,14,18)),
  category text NOT NULL,rock_type_ids text[] NOT NULL DEFAULT '{}',mixed boolean NOT NULL DEFAULT false,
  kind text NOT NULL CHECK(kind IN ('fill','boundary','line','point')),
  geometry public.geometry(Geometry,3857) NOT NULL,
  PRIMARY KEY(release_id,zoom_band,part)
);

CREATE INDEX overlay_display_parts_spatial ON rockexplorer.overlay_display_parts USING gist(geometry);

CREATE TABLE rockexplorer.overlay_display_activation (
  layer_id uuid PRIMARY KEY,release_id uuid REFERENCES rockexplorer.overlay_display_releases(id),failure text,attempted_at timestamptz
);

CREATE TABLE rockexplorer.national_tile_cache (
  cache_key text PRIMARY KEY CHECK(cache_key ~ '^[a-f0-9]{64}$'),
  byte_size bigint NOT NULL CHECK(byte_size>0),
  last_used_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  pinned_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX national_tile_cache_lru ON rockexplorer.national_tile_cache(last_used_at) WHERE pinned_until IS NULL;

CREATE TABLE rockexplorer.geographic_search_usage(provider text NOT NULL,day date NOT NULL,requests integer NOT NULL CHECK(requests>0),PRIMARY KEY(provider,day));

CREATE TABLE rockexplorer.storage_retention_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,operation_id uuid NOT NULL,action text NOT NULL,scope text NOT NULL,object_key text NOT NULL,evidence jsonb NOT NULL,evidence_sha256 text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());

CREATE TABLE rockexplorer.publication_imports(id uuid PRIMARY KEY,producer text NOT NULL,manifest_sha256 text NOT NULL UNIQUE,manifest jsonb NOT NULL,imported_at timestamptz NOT NULL DEFAULT clock_timestamp());

CREATE TABLE rockexplorer.dataset_configuration(id text NOT NULL,revision text NOT NULL,sha256 text NOT NULL,body jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(id,revision));

CREATE TABLE rockexplorer.active_configuration(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),id text NOT NULL,revision text NOT NULL,FOREIGN KEY(id,revision) REFERENCES rockexplorer.dataset_configuration(id,revision));

CREATE TABLE rockexplorer.jobs(id uuid PRIMARY KEY,kind text NOT NULL,input jsonb NOT NULL,state text NOT NULL CHECK(state IN ('PENDING','RUNNING','COMPLETE','FAILED','CANCELLED')),progress jsonb,lease_until timestamptz,created_at timestamptz NOT NULL DEFAULT clock_timestamp());

CREATE FUNCTION rockexplorer.overlay_search_text(input text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT rockexplorer.normalize_search_text(input) $$;



CREATE FUNCTION rockexplorer.immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Published geographic records are immutable' USING ERRCODE='55000'; END $$;

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.geographic_search_entries FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.geographic_search_entries FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.imagery_source_manifests FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.imagery_source_manifests FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.imagery_publications FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.imagery_publications FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.imagery_overview_publications FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.imagery_overview_publications FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.lneg_raster_releases FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.lneg_raster_releases FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.lneg_raster_maps FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.lneg_raster_maps FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.geology_data_releases FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.geology_data_releases FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.geology_data_activations FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.geology_data_activations FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.map_appearance_revisions FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.map_appearance_revisions FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.land_data_releases FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.land_data_releases FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.source_snapshots FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.source_snapshots FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.source_features FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.source_features FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.icnf_terrestrial_masks FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.icnf_terrestrial_masks FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.icnf_terrestrial_mask_parts FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.icnf_terrestrial_mask_parts FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.icnf_overlay_releases FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.icnf_overlay_releases FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.overlay_display_releases FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.overlay_display_releases FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.overlay_display_parts FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.overlay_display_parts FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.storage_retention_events FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.storage_retention_events FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.publication_imports FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.publication_imports FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.dataset_configuration FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.dataset_configuration FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();

CREATE TABLE rockexplorer.overlay_feature_parts(snapshot_id uuid NOT NULL,feature_key text NOT NULL,part integer NOT NULL,geometry geometry(Geometry,3857) NOT NULL,PRIMARY KEY(snapshot_id,feature_key,part),FOREIGN KEY(snapshot_id,feature_key) REFERENCES rockexplorer.source_features(snapshot_id,feature_key));
CREATE INDEX overlay_feature_parts_geometry ON rockexplorer.overlay_feature_parts USING gist(geometry);
CREATE TABLE rockexplorer.icnf_overlay_parts(release_id uuid NOT NULL REFERENCES rockexplorer.icnf_overlay_releases(id),kind text NOT NULL,zoom_band smallint NOT NULL,part integer NOT NULL,geometry geometry(Geometry,3857) NOT NULL,PRIMARY KEY(release_id,zoom_band,kind,part));
CREATE INDEX icnf_overlay_parts_geometry ON rockexplorer.icnf_overlay_parts USING gist(geometry);
CREATE INDEX overlay_display_parts_band ON rockexplorer.overlay_display_parts(release_id,zoom_band);
