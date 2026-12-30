// Admit only frozen shapes whose exact member fingerprint was publicly
// readable at the original freeze. Never copy raw record geometry. Execute
// with psql -v frozen_at=<UTC freeze receipt timestamp> -v ON_ERROR_STOP=1.
import {branchMembership,legacyOutlineScope,publicOutlineScope} from '../../services/climbing-api/dist/sector-outlines.js'

console.log(`BEGIN;
SET LOCAL statement_timeout='25s';
SET LOCAL lock_timeout='3s';
SET LOCAL jit=off;
SELECT pg_advisory_xact_lock(hashtextextended('climbing:outline-reconciler',0));
SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0));
WITH RECURSIVE visible AS MATERIALIZED (
  SELECT r.id,c.state->'record' r,c.state#>'{corrections,spatial}' correction
  FROM climbing.records r CROSS JOIN LATERAL (
    SELECT state,read_audiences FROM climbing.changes
    WHERE record_id=r.id AND created_at<=:'frozen_at'::timestamptz
    ORDER BY revision DESC LIMIT 1
  ) c
  WHERE r.state#>>'{record,kind}' IN ('REGION','AREA','SECTOR','BOULDER','CLIFF')
    AND c.state#>>'{record,stage}'<>'ARCHIVED' AND 'PUBLIC'=ANY(c.read_audiences)
    AND c.state#>>'{record,visibility}'='PUBLIC'
), ${branchMembership}, eligible AS (
  SELECT s.* FROM places p JOIN branches b ON b.parent=p.id
  JOIN climbing.outline_shapes s ON s.scope='${legacyOutlineScope}' AND s.record_id=p.id
    AND s.shape_sha256=b.fingerprint
  WHERE NOT p.decided AND s.footprint IS NOT NULL AND ST_IsValid(ST_GeomFromGeoJSON(s.footprint))
), added AS (
  INSERT INTO climbing.outline_shapes(scope,record_id,shape_sha256,point,footprint)
    SELECT '${publicOutlineScope}',record_id,shape_sha256,point,footprint FROM eligible
    ON CONFLICT(scope,record_id) DO NOTHING RETURNING record_id
)
SELECT (SELECT count(*) FROM eligible) AS proven_public, count(*) AS added FROM added;
${process.argv[2]==='--apply'?'COMMIT':'ROLLBACK'};`)
