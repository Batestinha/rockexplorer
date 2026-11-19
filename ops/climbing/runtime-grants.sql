-- Run through the immutable operator container as the database owner, after
-- creating the separate LOGIN role and applying migrations. Credentials are
-- provisioned separately and must never be included in this file.
BEGIN;
REVOKE ALL ON DATABASE climbing FROM PUBLIC;
GRANT CONNECT ON DATABASE climbing TO climbing_runtime;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA climbing FROM PUBLIC;
GRANT USAGE ON SCHEMA climbing,public TO climbing_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA climbing TO climbing_runtime;
GRANT INSERT,UPDATE ON climbing.records,climbing.aliases,climbing.source_heads TO climbing_runtime;
GRANT INSERT,UPDATE,DELETE ON climbing.climb_heads TO climbing_runtime;
GRANT INSERT ON climbing.climb_deliveries TO climbing_runtime;
GRANT INSERT,UPDATE ON climbing.facility_heads TO climbing_runtime;
GRANT INSERT ON climbing.facility_deliveries TO climbing_runtime;
GRANT INSERT,DELETE ON climbing.delivery_page_sets TO climbing_runtime;
GRANT INSERT ON climbing.delivery_pages TO climbing_runtime;
GRANT INSERT,UPDATE,DELETE ON climbing.approach_evidence_receipts TO climbing_runtime;
GRANT INSERT ON climbing.changes,climbing.mutations,climbing.source_deliveries,
  climbing.source_revisions,climbing.grouping_policy_revisions,climbing.community_vote_events,
  climbing.consensus_history_events,climbing.identity_merges TO climbing_runtime;
GRANT INSERT,UPDATE,DELETE ON climbing.structural_references,climbing.projection_references,climbing.import_findings,
  climbing.outline_shapes,climbing.outline_watermarks TO climbing_runtime;
GRANT INSERT,DELETE ON climbing.outline_dirty TO climbing_runtime;
GRANT INSERT,UPDATE,DELETE ON climbing.media_provider_parked TO climbing_runtime;
GRANT UPDATE ON climbing.snapshot_epoch TO climbing_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA climbing TO climbing_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA climbing FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA climbing TO climbing_runtime;
-- PostGIS is installed in public. Neither this role nor PUBLIC may create
-- objects there; include it so geography types, operators and functions resolve.
ALTER ROLE climbing_runtime SET search_path=pg_catalog,climbing,public;
DO $$ BEGIN
 IF has_schema_privilege('climbing_runtime','public','CREATE') OR
    has_schema_privilege('climbing_runtime','climbing','CREATE') THEN
   RAISE EXCEPTION 'The runtime role must not create schema objects';
 END IF;
END $$;
COMMIT;
