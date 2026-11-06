BEGIN;
-- Validate the final transaction graph, including an edit to a parent's kind.
-- Historical source claims and immutable revisions remain untouched.
CREATE FUNCTION climbing.require_container_levels() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS(
  SELECT 1 FROM climbing.records child
  LEFT JOIN climbing.records parent ON parent.id=child.state#>>'{record,parentId}'
  WHERE (child.id=NEW.id OR child.state#>>'{record,parentId}'=NEW.id) AND (
   child.state#>>'{record,kind}'='REGION' AND child.state#>>'{record,parentId}' IS NOT NULL OR
   child.state#>>'{record,kind}'='AREA' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'REGION' OR
   child.state#>>'{record,kind}'='SECTOR' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'AREA' OR
   child.state#>>'{record,kind}' IN ('BOULDER','LOW_CLIFF') AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'SECTOR'
  )
 ) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Climbing containers require the immediate parent level'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER climbing_container_levels AFTER INSERT OR UPDATE ON climbing.records
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION climbing.require_container_levels();
REVOKE ALL ON FUNCTION climbing.require_container_levels() FROM PUBLIC;
INSERT INTO climbing.migrations(version) VALUES(10);
COMMIT;
