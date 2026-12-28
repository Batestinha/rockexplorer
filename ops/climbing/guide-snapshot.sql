-- One bounded sector and its children. The host supplies a reviewed UUID list.
-- Input is a psql variable, never a model-generated SQL fragment.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='12s';
SET LOCAL jit=off;
WITH requested AS MATERIALIZED (
 SELECT DISTINCT x::uuid::text id FROM unnest(string_to_array(:'sectors',',')) x LIMIT 33
), sectors AS MATERIALIZED (
 SELECT r.id FROM requested a JOIN climbing.records r ON r.id=a.id
 WHERE r.state#>>'{record,kind}'='SECTOR' AND r.state#>>'{record,stage}'<>'ARCHIVED'
), first_level AS MATERIALIZED (
 SELECT r.id FROM sectors s JOIN climbing.records r ON r.state#>>'{record,parentId}'=s.id
), access_refs AS MATERIALIZED (
 SELECT DISTINCT a.id FROM sectors s JOIN climbing.records r ON r.id=s.id
 CROSS JOIN LATERAL jsonb_array_elements_text(
   coalesce(r.state#>'{record,container,access,parkingIds}','[]'::jsonb) ||
   coalesce(r.state#>'{record,container,access,approachIds}','[]'::jsonb)) a(id)
 JOIN climbing.records x ON x.id=a.id AND x.state#>>'{record,kind}' IN ('PARKING','APPROACH')
), scope AS MATERIALIZED (
 SELECT id FROM access_refs UNION SELECT id FROM sectors UNION SELECT id FROM first_level UNION
 SELECT r.id FROM first_level s JOIN climbing.records r ON r.state#>>'{record,parentId}'=s.id
), rows AS (
 SELECT r.id, r.state - 'contributions' - 'corrections' ||
   jsonb_build_object('humanEdited',EXISTS(SELECT FROM climbing.changes c
     WHERE c.record_id=r.id AND c.actor NOT LIKE 'service:%'
     AND NOT(c.actor='migration:climbing-core' AND c.operation='CREATE')),
     'protected',COALESCE((r.state->>'createdByHuman')::boolean,true) OR
       r.state ?| ARRAY['pendingUpdate','reviewHold','pendingCorrections','pendingCompletion']
       OR r.state#>>'{record,review}' IS NOT DISTINCT FROM 'PENDING'
       OR EXISTS(SELECT FROM climbing.climb_heads h WHERE h.operation='UPSERT'
                  AND (h.climb_id=r.id OR h.context_ids @> ARRAY[r.id]::text[]))) item
 FROM scope s JOIN climbing.records r ON r.id=s.id
 WHERE (SELECT count(*) FROM requested) BETWEEN 1 AND 32
 AND (SELECT count(*) FROM requested)=(SELECT count(*) FROM sectors)
 AND (SELECT count(*) FROM scope)<=10000
)
SELECT json_agg(item ORDER BY id) FROM rows;
ROLLBACK;
