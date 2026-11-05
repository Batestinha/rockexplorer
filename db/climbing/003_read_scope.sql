BEGIN;
-- Structural dependencies are indexed separately from record JSON. Audience
-- isolation must happen before pagination or traversing the climbing graph.
CREATE TABLE climbing.structural_references (
  record_id text NOT NULL REFERENCES climbing.records(id),
  target_id text NOT NULL REFERENCES climbing.records(id) DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY(record_id,target_id)
);
CREATE INDEX structural_references_target ON climbing.structural_references(target_id);
CREATE FUNCTION climbing.refresh_structural_references() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM climbing.structural_references WHERE record_id=NEW.id;
  INSERT INTO climbing.structural_references(record_id,target_id)
    SELECT DISTINCT NEW.id,value FROM jsonb_array_elements_text(
      jsonb_build_array(NEW.state#>'{record,parentId}',NEW.state#>'{record,parkingId}') ||
      coalesce(NEW.state#>'{record,segmentIds}','[]'::jsonb)) WHERE value IS NOT NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER records_structural_references AFTER INSERT OR UPDATE OF state ON climbing.records
  FOR EACH ROW EXECUTE FUNCTION climbing.refresh_structural_references();
INSERT INTO climbing.structural_references(record_id,target_id)
  SELECT DISTINCT r.id,value FROM climbing.records r CROSS JOIN LATERAL jsonb_array_elements_text(
    jsonb_build_array(r.state#>'{record,parentId}',r.state#>'{record,parkingId}') ||
    coalesce(r.state#>'{record,segmentIds}','[]'::jsonb)) WHERE value IS NOT NULL;

CREATE FUNCTION climbing.readable_ids(audiences text[]) RETURNS TABLE(id text)
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE hidden(id) AS (
    SELECT r.id FROM climbing.records r WHERE NOT(r.state#>>'{record,visibility}'=ANY(audiences))
      OR r.state#>>'{record,stage}'='ARCHIVED'
    UNION
    SELECT r.record_id FROM climbing.structural_references r JOIN hidden h ON h.id=r.target_id
  ) SELECT r.id FROM climbing.records r WHERE NOT EXISTS(SELECT 1 FROM hidden h WHERE h.id=r.id)
$$;
ALTER TABLE climbing.changes ADD COLUMN read_audiences text[] NOT NULL DEFAULT '{}';
-- Record which audiences could actually see a committed revision, including
-- its structural context. A nominally public child of a private parent has
-- never been public and must not leak its identity as a withdrawal event.
CREATE FUNCTION climbing.record_audiences(subject text) RETURNS text[] LANGUAGE sql STABLE AS $$
  WITH RECURSIVE closure(id) AS (
    SELECT subject UNION SELECT r.target_id FROM climbing.structural_references r JOIN closure c ON c.id=r.record_id
  ) SELECT CASE WHEN bool_or(r.id IS NULL OR r.state#>>'{record,stage}'='ARCHIVED') THEN '{}'::text[]
    ELSE CASE max(CASE r.state#>>'{record,visibility}' WHEN 'PRIVATE' THEN 3 WHEN 'MEMBERS' THEN 2 ELSE 1 END)
      WHEN 3 THEN ARRAY['PRIVATE'] WHEN 2 THEN ARRAY['MEMBERS','PRIVATE'] ELSE ARRAY['PUBLIC','MEMBERS','PRIVATE'] END END
    FROM closure c LEFT JOIN climbing.records r ON r.id=c.id
$$;
CREATE FUNCTION climbing.capture_change_audiences() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.read_audiences=climbing.record_audiences(NEW.record_id);RETURN NEW;END $$;
CREATE TRIGGER change_audiences BEFORE INSERT ON climbing.changes
  FOR EACH ROW EXECUTE FUNCTION climbing.capture_change_audiences();
INSERT INTO climbing.migrations(version) VALUES(3);
COMMIT;
