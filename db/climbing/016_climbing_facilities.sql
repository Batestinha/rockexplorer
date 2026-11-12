BEGIN;
-- Facilities are standalone venues, optionally organized by region or area.
-- No existing rows, claims or source identities change.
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
   child.state#>>'{record,kind}'='PITCH' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'ROUTE' OR
   child.state#>>'{record,kind}'='CLIMBING_FACILITY' AND child.state#>>'{record,parentId}' IS NOT NULL AND coalesce(parent.state#>>'{record,kind}','') NOT IN ('REGION','AREA')
  )
 ) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Climbing records require their immediate parent kind'; END IF;
 RETURN NULL;
END $$;
INSERT INTO climbing.migrations(version) VALUES(16);
COMMIT;
