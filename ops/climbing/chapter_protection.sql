-- Read-only. Bind the record IDs to the current chapter snapshot in psql.
-- Identify changes to individual fields without exporting contributors or logbook entries.
WITH scoped AS (
  SELECT id, state, (state#>>'{record,revision}')::integer revision
  FROM climbing.records WHERE id=ANY(:'ids'::text[])
), history AS (
  SELECT c.record_id, c.revision, c.actor, c.state->'record' AS r,
      lag(c.state->'record') OVER(PARTITION BY c.record_id ORDER BY c.revision) AS prior
  FROM climbing.changes c JOIN scoped s ON c.record_id=s.id
), protected AS (
  SELECT DISTINCT h.record_id, k
  FROM history h CROSS JOIN LATERAL jsonb_object_keys(h.r) k
  WHERE h.actor NOT LIKE 'service:%' AND h.actor<>'migration:climbing-core'
    AND h.r->k IS DISTINCT FROM h.prior->k
)
SELECT json_object_agg(s.id,json_build_object(
  'revision',s.revision,
  'fields',ARRAY(SELECT k FROM protected WHERE record_id=s.id
                 UNION SELECT jsonb_object_keys(s.state->'corrections') ORDER BY 1),
  'logged', EXISTS(SELECT FROM climbing.climb_heads h WHERE h.operation='UPSERT'
      AND (h.climb_id=s.id OR h.context_ids @> ARRAY[s.id]::text[]))
) ORDER BY s.id) FROM scoped s;
