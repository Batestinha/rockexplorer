-- Keep the published overlay normalization policy byte-for-byte compatible.
CREATE OR REPLACE FUNCTION rockexplorer.overlay_search_text(input text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $$
 SELECT translate(lower(input),'áàâãäåéèêëíìîïóòôõöúùûüçñ','aaaaaaeeeeiiiiooooouuuucn')
$$;
ALTER TABLE rockexplorer.source_snapshots ADD COLUMN acquisition jsonb, ADD COLUMN normalized_sha256 text;
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.overlay_feature_parts FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.overlay_feature_parts FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON rockexplorer.icnf_overlay_parts FOR EACH ROW EXECUTE FUNCTION rockexplorer.immutable_record();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON rockexplorer.icnf_overlay_parts FOR EACH STATEMENT EXECUTE FUNCTION rockexplorer.immutable_record();
