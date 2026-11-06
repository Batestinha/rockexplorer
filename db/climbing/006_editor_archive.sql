BEGIN;
-- Archived records remain addressable in the editor. The viewer continues to
-- use readable_ids, which excludes them. Visibility still propagates through
-- every structural dependency before an editor can inspect or restore a row.
CREATE FUNCTION climbing.editor_readable_ids(audiences text[]) RETURNS TABLE(id text)
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE hidden(id) AS (
    SELECT r.id FROM climbing.records r WHERE NOT(r.state#>>'{record,visibility}'=ANY(audiences))
    UNION
    SELECT r.record_id FROM climbing.structural_references r JOIN hidden h ON h.id=r.target_id
  ) SELECT r.id FROM climbing.records r WHERE NOT EXISTS(SELECT 1 FROM hidden h WHERE h.id=r.id)
$$;
INSERT INTO climbing.migrations(version) VALUES(6);
COMMIT;
