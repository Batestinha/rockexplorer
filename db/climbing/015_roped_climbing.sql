BEGIN;
-- Additive parent validation; original records, claims, aliases and grades are
-- unchanged. Legacy source reclassification is a separate previewed operation.
CREATE OR REPLACE FUNCTION climbing.require_container_levels() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS(
  SELECT 1 FROM climbing.records child
  LEFT JOIN climbing.records parent ON parent.id=child.state#>>'{record,parentId}'
  WHERE (child.id=NEW.id OR child.state#>>'{record,parentId}'=NEW.id) AND (
   child.state#>>'{record,kind}'='REGION' AND child.state#>>'{record,parentId}' IS NOT NULL OR
   child.state#>>'{record,kind}'='AREA' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'REGION' OR
   child.state#>>'{record,kind}'='SECTOR' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'AREA' OR
   child.state#>>'{record,kind}' IN ('BOULDER','LOW_CLIFF','CLIFF') AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'SECTOR' OR
   child.state#>>'{record,kind}'='ROUTE' AND coalesce(parent.state#>>'{record,kind}','') NOT IN ('CLIFF','SECTOR') OR
   child.state#>>'{record,kind}'='PITCH' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'ROUTE'
  )
 ) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Climbing records require their immediate parent kind'; END IF;
 RETURN NULL;
END $$;
-- Every relationship affecting a route's visible projection invalidates saved
-- projections when its target changes audience, including shared pitches.
CREATE OR REPLACE FUNCTION climbing.refresh_projection_references() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM climbing.projection_references WHERE record_id=NEW.id;
 INSERT INTO climbing.projection_references(record_id,target_id)
 SELECT NEW.id,value FROM (
  SELECT jsonb_array_elements_text(coalesce(NEW.state#>'{record,sectorIds}','[]'::jsonb)) value
  UNION SELECT jsonb_array_elements_text(media->'problemIds') FROM jsonb_array_elements(NEW.state#>'{record,media}') media
  UNION SELECT r->>'problemId' FROM jsonb_array_elements(NEW.state#>'{record,media}') media
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(media#>'{presentation,routes}','[]'::jsonb)) r
  UNION SELECT jsonb_array_elements_text(coalesce(NEW.state#>'{record,route,pitchIds}','[]'::jsonb))
  UNION SELECT NEW.state#>>'{record,route,variantOfId}'
  UNION SELECT jsonb_array_elements_text(coalesce(NEW.state#>'{record,route,startSegmentIds}','[]'::jsonb))
  UNION SELECT jsonb_array_elements_text(coalesce(step->'segmentIds','[]'::jsonb))
    FROM jsonb_array_elements(coalesce(NEW.state#>'{record,route,descents}','[]'::jsonb)) descent
    CROSS JOIN LATERAL jsonb_array_elements(descent->'steps') step WHERE step->>'kind'='WALK'
 ) refs WHERE value IS NOT NULL;
 RETURN NEW;
END $$;
DROP TRIGGER records_projection_references_update ON climbing.records;
CREATE TRIGGER records_projection_references_update AFTER UPDATE OF state ON climbing.records
 FOR EACH ROW WHEN (
  OLD.state#>'{record,sectorIds}' IS DISTINCT FROM NEW.state#>'{record,sectorIds}' OR
  OLD.state#>'{record,media}' IS DISTINCT FROM NEW.state#>'{record,media}' OR
  OLD.state#>'{record,route,pitchIds}' IS DISTINCT FROM NEW.state#>'{record,route,pitchIds}' OR
  OLD.state#>'{record,route,variantOfId}' IS DISTINCT FROM NEW.state#>'{record,route,variantOfId}' OR
  OLD.state#>'{record,route,startSegmentIds}' IS DISTINCT FROM NEW.state#>'{record,route,startSegmentIds}' OR
  OLD.state#>'{record,route,descents}' IS DISTINCT FROM NEW.state#>'{record,route,descents}')
 EXECUTE FUNCTION climbing.refresh_projection_references();
INSERT INTO climbing.migrations(version) VALUES(15);
COMMIT;
