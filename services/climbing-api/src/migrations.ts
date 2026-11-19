/** Every owner schema migration, in order. `operator.js migrate` applies the missing ones; the API refuses to
 * start on any schema version but the last (main.ts pins it). A migration file without an entry here would
 * leave production one version short and the new owner unable to start. */
export const CLIMBING_MIGRATIONS=[[1,'001_core.sql'],[2,'002_backfill.sql'],[3,'003_read_scope.sql'],[4,'004_projection_scope.sql'],
  [5,'005_source_ledger.sql'],[6,'006_editor_archive.sql'],[7,'007_editor_evidence.sql'],[8,'008_grouping.sql'],[9,'009_media_providers.sql'],
  [10,'010_container_levels.sql'],[11,'011_import_findings.sql'],[12,'012_reference_trigger_paths.sql'],[13,'013_outline_reconciler.sql'],
  [14,'014_approach_terminals.sql'],[15,'015_roped_climbing.sql'],[16,'016_climbing_facilities.sql'],[17,'017_public_records.sql'],
  [18,'018_rocksuite_climbs.sql'],[19,'019_climb_preparation.sql'],[20,'020_discovery_lead_lifecycle.sql'],[21,'021_retire_potential_stage.sql'],
  [22,'022_authoritative_ratings.sql'],[23,'023_delivery_pages.sql'],[24,'024_approach_evidence_receipts.sql'],
  [25,'025_facility_contributions.sql'],[26,'026_media_provider_parked.sql'],[27,'027_assembly_snapshot_epoch.sql']] as const;
