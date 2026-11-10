BEGIN;
-- Both reference tables are functions of a few record paths. Rewriting them on every
-- state update churned thousands of rows per delivery for nothing: most updates are
-- revision-only outline invalidations (903 of 937 records in one 2026-11-09 delivery).
-- Refresh on insert, and on update only when a path the refresh reads has changed.
DROP TRIGGER records_structural_references ON climbing.records;
CREATE TRIGGER records_structural_references_insert AFTER INSERT ON climbing.records
  FOR EACH ROW EXECUTE FUNCTION climbing.refresh_structural_references();
CREATE TRIGGER records_structural_references_update AFTER UPDATE OF state ON climbing.records
  FOR EACH ROW WHEN (
    OLD.state#>'{record,parentId}' IS DISTINCT FROM NEW.state#>'{record,parentId}' OR
    OLD.state#>'{record,parkingId}' IS DISTINCT FROM NEW.state#>'{record,parkingId}' OR
    OLD.state#>'{record,segmentIds}' IS DISTINCT FROM NEW.state#>'{record,segmentIds}')
  EXECUTE FUNCTION climbing.refresh_structural_references();
DROP TRIGGER records_projection_references ON climbing.records;
CREATE TRIGGER records_projection_references_insert AFTER INSERT ON climbing.records
  FOR EACH ROW EXECUTE FUNCTION climbing.refresh_projection_references();
CREATE TRIGGER records_projection_references_update AFTER UPDATE OF state ON climbing.records
  FOR EACH ROW WHEN (
    OLD.state#>'{record,sectorIds}' IS DISTINCT FROM NEW.state#>'{record,sectorIds}' OR
    OLD.state#>'{record,media}' IS DISTINCT FROM NEW.state#>'{record,media}')
  EXECUTE FUNCTION climbing.refresh_projection_references();
INSERT INTO climbing.migrations(version) VALUES(12);
COMMIT;
