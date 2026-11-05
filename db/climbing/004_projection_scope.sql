BEGIN;
-- These references affect a field's projection, not the visibility of the whole
-- record. A private climb hides its topo; it does not hide the public boulder.
CREATE TABLE climbing.projection_references (
  record_id text NOT NULL REFERENCES climbing.records(id),
  target_id text NOT NULL REFERENCES climbing.records(id) DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY(record_id,target_id)
);
CREATE INDEX projection_references_target ON climbing.projection_references(target_id);
CREATE FUNCTION climbing.refresh_projection_references() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM climbing.projection_references WHERE record_id=NEW.id;
  INSERT INTO climbing.projection_references(record_id,target_id)
    SELECT NEW.id,value FROM (
      SELECT jsonb_array_elements_text(coalesce(NEW.state#>'{record,sectorIds}','[]'::jsonb)) value
      UNION SELECT jsonb_array_elements_text(media->'problemIds')
        FROM jsonb_array_elements(NEW.state#>'{record,media}') media
      UNION SELECT route->>'problemId' FROM jsonb_array_elements(NEW.state#>'{record,media}') media
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(media#>'{presentation,routes}','[]'::jsonb)) route
    ) refs WHERE value IS NOT NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER records_projection_references AFTER INSERT OR UPDATE OF state ON climbing.records
  FOR EACH ROW EXECUTE FUNCTION climbing.refresh_projection_references();
INSERT INTO climbing.projection_references(record_id,target_id)
  SELECT r.id,refs.value FROM climbing.records r CROSS JOIN LATERAL (
    SELECT jsonb_array_elements_text(coalesce(r.state#>'{record,sectorIds}','[]'::jsonb)) value
    UNION SELECT jsonb_array_elements_text(media->'problemIds') FROM jsonb_array_elements(r.state#>'{record,media}') media
    UNION SELECT route->>'problemId' FROM jsonb_array_elements(r.state#>'{record,media}') media
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(media#>'{presentation,routes}','[]'::jsonb)) route
  ) refs WHERE refs.value IS NOT NULL;
CREATE FUNCTION climbing.projection_scope(subject text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_array(target_id,climbing.record_audiences(target_id)) ORDER BY target_id),'[]'::jsonb)
  FROM climbing.projection_references WHERE record_id=subject
$$;
CREATE VIEW climbing.read_dependencies AS
  SELECT record_id,target_id FROM climbing.structural_references
  UNION SELECT record_id,target_id FROM climbing.projection_references;
INSERT INTO climbing.migrations(version) VALUES(4);
COMMIT;
