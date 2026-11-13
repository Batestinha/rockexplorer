BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0));

-- All active climbing records have the same audience. Authentication and
-- protected-media scopes remain at their existing owner boundaries. Retain the
-- v1 function signatures while removing record/ancestor visibility filtering.
CREATE OR REPLACE FUNCTION climbing.readable_ids(audiences text[]) RETURNS TABLE(id text)
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE archived(id) AS (
    SELECT r.id FROM climbing.records r WHERE r.state#>>'{record,stage}'='ARCHIVED'
    UNION SELECT r.record_id FROM climbing.structural_references r JOIN archived a ON a.id=r.target_id
  ) SELECT r.id FROM climbing.records r WHERE NOT EXISTS(SELECT 1 FROM archived a WHERE a.id=r.id)
$$;
CREATE OR REPLACE FUNCTION climbing.editor_readable_ids(audiences text[]) RETURNS TABLE(id text)
LANGUAGE sql STABLE AS $$ SELECT id FROM climbing.records $$;
CREATE OR REPLACE FUNCTION climbing.record_audiences(subject text) RETURNS text[] LANGUAGE sql STABLE AS $$
  WITH RECURSIVE closure(id) AS (
    SELECT subject UNION SELECT r.target_id FROM climbing.structural_references r JOIN closure c ON c.id=r.record_id
  ) SELECT CASE WHEN bool_or(r.id IS NULL OR r.state#>>'{record,stage}'='ARCHIVED') THEN '{}'::text[]
    ELSE ARRAY['PUBLIC','MEMBERS','PRIVATE'] END FROM closure c LEFT JOIN climbing.records r ON r.id=c.id
$$;

-- Migrate only current projection metadata, never signed facts, provider media,
-- immutable history or original imports. Old snapshots remain readable through
-- the explicit legacy-state decoder. Every changed current row gets an audit
-- revision so both application caches receive exactly the same transition.
CREATE FUNCTION pg_temp.public_state(input jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_set(jsonb_set(jsonb_set(input,'{record,visibility}','"PUBLIC"'),
    '{contributions}',coalesce((SELECT jsonb_agg(jsonb_set(c,'{fields,visibility}','"PUBLIC"') ORDER BY ordinal)
      FROM jsonb_array_elements(input->'contributions') WITH ORDINALITY AS rows(c,ordinal)),'[]'::jsonb)),
    '{corrections}',coalesce(input->'corrections','{}'::jsonb)-'visibility')
    || CASE WHEN input ? 'derivations' THEN jsonb_build_object('derivations',(input->'derivations')-'visibility') ELSE '{}'::jsonb END
$$;
WITH normalized AS MATERIALIZED (
  SELECT id,revision,pg_temp.public_state(state) state FROM climbing.records
), changed AS (
  UPDATE climbing.records r SET revision=r.revision+1,
    state=jsonb_set(n.state,'{record,revision}',to_jsonb(r.revision+1)),updated_at=clock_timestamp()
  FROM normalized n WHERE r.id=n.id AND r.state IS DISTINCT FROM n.state
  RETURNING r.id,r.revision,r.state
)
INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
SELECT id,revision,'EDIT','service:rockexplorer:public-records','user:public-climbing-records-20261113',
  '532e84a6-1d1f-456c-9ba4-842139563e91'::uuid,state FROM changed;

SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE climbing.records ADD CONSTRAINT records_are_public CHECK((state#>>'{record,visibility}') IS NOT DISTINCT FROM 'PUBLIC');
INSERT INTO climbing.migrations(version) VALUES(17);
COMMIT;
