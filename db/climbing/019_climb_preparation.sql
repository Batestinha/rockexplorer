BEGIN;
-- Existing signed deliveries retain their historical ancestry semantics. New
-- producer records explicitly identify physical rock ownership.
CREATE OR REPLACE FUNCTION climbing.require_container_levels() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM climbing.records child LEFT JOIN climbing.records parent ON parent.id=child.state#>>'{record,parentId}'
  WHERE (child.id=NEW.id OR child.state#>>'{record,parentId}'=NEW.id) AND (
   child.state#>>'{record,kind}'='LOW_CLIFF' OR
   child.state#>>'{record,kind}'='REGION' AND child.state#>>'{record,parentId}' IS NOT NULL OR
   child.state#>>'{record,kind}'='AREA' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'REGION'
    AND NOT(child.state#>>'{record,parentId}' IS NULL AND coalesce(child.state#>>'{record,parentOmission,element}','')='region') OR
   child.state#>>'{record,kind}'='SECTOR' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'AREA'
    AND NOT(child.state#>>'{record,parentId}' IS NULL AND coalesce(child.state#>>'{record,parentOmission,element}','')='area') OR
   child.state#>>'{record,kind}' IN('BOULDER','CLIFF') AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'SECTOR'
    AND NOT(child.state#>>'{record,parentId}' IS NULL AND coalesce(child.state#>>'{record,parentOmission,element}','')='sector') OR
   child.state#>'{record,climb}' IS NOT NULL AND (
    CASE WHEN child.state#>>'{record,climb,ownership}'='ROCK' THEN
      child.state#>>'{record,parentId}' IS DISTINCT FROM child.state#>>'{record,climb,rockId}' OR
      child.state#>>'{record,parentId}' IS NULL OR
      parent.state#>>'{record,kind}' IS DISTINCT FROM CASE WHEN child.state#>>'{record,kind}'='PROBLEM' THEN 'BOULDER' ELSE 'CLIFF' END
    ELSE child.state#>>'{record,parentId}' IS DISTINCT FROM child.state#>>'{record,climb,sectorId}' OR
      child.state#>>'{record,parentId}' IS NOT NULL AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'SECTOR' END) OR
   child.state#>'{record,climb}' IS NULL AND (
    child.state#>>'{record,kind}'='ROUTE' AND coalesce(parent.state#>>'{record,kind}','') NOT IN('CLIFF','SECTOR') OR
    child.state#>>'{record,kind}'='PITCH' AND parent.state#>>'{record,kind}' IS DISTINCT FROM 'ROUTE')
  )) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Invalid RockSuite ancestry or retired record kind'; END IF;
 RETURN NULL;
END $$;

ALTER TABLE climbing.changes DROP CONSTRAINT changes_operation_check;
ALTER TABLE climbing.changes ADD CONSTRAINT changes_operation_check CHECK(operation IN('CREATE','CONTRIBUTE','EDIT','MERGE','OBSERVE','MEDIA','GROUPING_POLICY','CLIMB_DELIVERY','SOURCE_WITHDRAWAL'));
INSERT INTO climbing.migrations(version) VALUES(19);
COMMIT;
