-- Uploaded files that became part of a dataset edition are retained sources: an edition names their bytes for good.
-- They join the artifact inventory under their own kind, so a recovery capture lists them and a restore verifies them
-- under the catalogue's own storage root. Mounted directories and remote services are not copied and are not listed.
ALTER TABLE rockexplorer.artifact_inventory DROP CONSTRAINT artifact_inventory_kind_check;
ALTER TABLE rockexplorer.artifact_inventory ADD CONSTRAINT artifact_inventory_kind_check
  CHECK (kind IN ('ARCHIVE','GLOBAL_ARCHIVE','ARTIFACT','NAVIGATION','CATALOGUE_SOURCE'));

-- Editions activated before this migration: their uploaded files are listed now. Empty files have no bytes to retain.
INSERT INTO rockexplorer.artifact_inventory(kind,key,sha256,byte_size)
SELECT DISTINCT ON (file.location) 'CATALOGUE_SOURCE',file.location,file.sha256,file.byte_size
FROM rockexplorer.catalogue_edition_files file
WHERE file.storage='UPLOAD' AND file.byte_size>0
ORDER BY file.location
ON CONFLICT DO NOTHING;
