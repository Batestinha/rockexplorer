// Emit the single cutover transaction for psql. It snapshots displayed data
// only, without editing a source, changing a record or generating a polygon.
import {branchInputs,legacyOutlineScope,displayedShapes} from '../../services/climbing-api/dist/sector-outlines.js'
import {REPLICA_OUTLINE_SCOPE,outlineScopeKey} from '../../services/climbing-api/dist/outline-reconciler.js'

const live=outlineScopeKey(REPLICA_OUTLINE_SCOPE)
const bind=query=>query.replaceAll('$1',"ARRAY['PUBLIC','MEMBERS','PRIVATE']").replaceAll('$2',"'"+legacyOutlineScope+"'")
const input=bind(branchInputs('readable_ids'))
let select
await displayedShapes({query:async sql=>{select=bind(sql);return {rows:[]}}},REPLICA_OUTLINE_SCOPE)
console.log(`BEGIN;
SET LOCAL statement_timeout='25s';
SET LOCAL lock_timeout='3s';
SET LOCAL jit=off;
SELECT pg_advisory_xact_lock(hashtextextended('climbing:outline-reconciler',0));
SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0));
DO $$ BEGIN
 IF EXISTS(SELECT FROM climbing.outline_dirty) THEN RAISE EXCEPTION 'Await reconciliation'; END IF;
 IF EXISTS(SELECT FROM climbing.outline_shapes WHERE scope='${legacyOutlineScope}')
 THEN RAISE EXCEPTION 'Baseline already retained'; END IF;
END $$;
${input}
INSERT INTO climbing.outline_shapes(scope,record_id,shape_sha256,point,footprint)
 SELECT '${legacyOutlineScope}',p.id,b.fingerprint,s.point,s.footprint
 FROM places p JOIN branches b ON b.parent=p.id
 JOIN climbing.outline_shapes s ON s.record_id=p.id AND s.scope='${live}'
 WHERE NOT p.decided AND s.footprint IS NOT NULL;
DO $$ DECLARE drift integer; BEGIN
 SELECT count(*) INTO drift FROM (${select}) n FULL JOIN
  (SELECT record_id,point,footprint FROM climbing.outline_shapes WHERE scope='${live}') o
 ON o.record_id=n.id WHERE o.point IS DISTINCT FROM n.point OR o.footprint IS DISTINCT FROM n.footprint;
 IF drift<>0 THEN RAISE EXCEPTION 'Cutover would change % unreviewed shapes',drift; END IF;
END $$;
${process.argv[2]==='--apply'?'COMMIT':'ROLLBACK'};`)
