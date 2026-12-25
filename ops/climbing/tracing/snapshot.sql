-- Initial enrollment only. Incremental refreshes use exact holder ids from climbing.changes.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL jit = off;
SELECT json_build_object('through',COALESCE(max(sequence),0)) FROM climbing.changes;
WITH records AS (
 SELECT id, state->'record' r FROM climbing.records
 WHERE state#>>'{record,visibility}'='PUBLIC'
 AND state#>>'{record,stage}' <> 'ARCHIVED'
 AND state#>>'{record,review}' IS DISTINCT FROM 'PENDING'
 AND NOT state ?| array['reviewHold','pendingCorrections','pendingUpdate','pendingCompletion']
 AND state#>>'{record,obsolete,reason}' IS NULL
 AND state#>>'{record,kind}' IN ('PROBLEM','ROUTE','PITCH','BOULDER','CLIFF','SECTOR')
)
SELECT json_build_object('holder',id,'name',r->>'name','label',r->>'printedLabel',
 'kind',r->>'kind','parent',r->>'parentId','revision',r->'revision','sha',m->>'sha256',
 'asset',m->>'assetId','provider',m->>'provider','members',m->'problemIds',
 'published',EXISTS(SELECT 1 FROM jsonb_array_elements(r->'media') t WHERE t->>'status'='READY'
 AND t#>>'{publication,originalSha256}'=m->>'sha256'))
FROM records CROSS JOIN LATERAL jsonb_array_elements(r->'media') m
WHERE m->>'kind'='PHOTO' AND m->>'status'='READY'
 AND m->>'sha256' ~ '^[0-9a-f]{64}$' AND m->>'assetId' IS NOT NULL
 AND m->>'documentaryPhoto' IS NULL AND m->>'preparation' IS NULL
 AND (m#>>'{imageView,role}' IS NULL OR m#>>'{imageView,role}'='ORIGINAL')
 AND jsonb_array_length(m->'problemIds')>0
ORDER BY id;
ROLLBACK;
