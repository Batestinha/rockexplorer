import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {Visibility} from '../../../dist/climbing/model.js';
import {canonicalHash} from './canonical-hash.js';
import {displayedShapes,OUTLINE_TOLERANCE_DEGREES} from './sector-outlines.js';

/** The only audience whose outlines a consumer keeps by revision: the replica feed (store.replica, read by
 * rockdev-cache). Explorer and editor reads compute outlines live behind the change-sequence fingerprint, so they
 * need no revision when a neighbour's shape moves. */
export const REPLICA_OUTLINE_SCOPE:readonly Visibility[]=['PUBLIC','MEMBERS','PRIVATE'];
export const outlineScopeKey=(visibilities:readonly Visibility[])=>'live:'+[...visibilities].sort().join(',');
export const containerProjectionScopeKey=(visibilities:readonly Visibility[])=>outlineScopeKey(visibilities)+':derived-containers-v1';
const ACTOR='service:rockexplorer:outline-reconciler',DECISION='outline-reconciler:v1';
const LOCK="hashtextextended('climbing:outline-reconciler',0)";

export type OutlineReconciliation={
  outcome:'idle'|'busy'|'seeded'|'reconciled';
  /** Dirty marks this run covered and cleared. */
  marks:number;
  /** Records given a revision because their displayed shape changed. */
  bumped:number;
  /** Published shapes that appeared, disappeared, or moved beyond the tolerance (their records are bumped). */
  added:number;removed:number;moved:number;
  /** Legacy cached containers whose source position metadata is no longer displayed. */
  reprojected:number;
  /** Shapes recomputed with a different hash but within the tolerance of what was published (no bump). */
  renoded:number;
  /** The change sequence the snapshot covered. */
  through:string|null;
  mutationId:string|null;
  computeMs:number;
  durationMs:number;
};

/** One pass: compute every displayed shape in a read-only snapshot, outside the write lock, and compare it with the
 * shapes last published. Only records whose shape differs get a revision, under the write lock, in the same
 * transaction that stores their new hashes and clears the marks the snapshot covered. A crash anywhere before that
 * commit changes nothing, so the next pass recomputes the same answer. The first pass on an empty table only seeds.
 * `force` runs a pass with no marks: after a release that changed how outlines are drawn. `publishAll` also bumps
 * every displayed shape, seeded or not: for caches that may hold shapes this table never saw. */
export async function reconcileOutlines(pool:Pool,options:{scope?:readonly Visibility[];force?:boolean;publishAll?:boolean;
  afterCompute?:()=>Promise<void>|void}={}):Promise<OutlineReconciliation>{
  const started=performance.now(),visibilities=options.scope??REPLICA_OUTLINE_SCOPE,scope=outlineScopeKey(visibilities),projectionScope=containerProjectionScopeKey(visibilities);
  const result=(outcome:OutlineReconciliation['outcome'],fields:Partial<OutlineReconciliation>={}):OutlineReconciliation=>
    ({outcome,marks:0,bumped:0,added:0,removed:0,moved:0,reprojected:0,renoded:0,through:null,mutationId:null,computeMs:0,...fields,
      durationMs:Math.round(performance.now()-started)});
  const client:PoolClient=await pool.connect();let locked=false,broken:Error|undefined;
  try{
    // Single flight across owner processes; the lock is the session's, so a lost connection releases it.
    locked=(await client.query<{locked:boolean}>(`SELECT pg_try_advisory_lock(${LOCK}) locked`)).rows[0]!.locked;
    if(!locked)return result('busy');
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='30s'");
    const snapshot=(await client.query<{through:string;marks:string[];seeded:boolean;projection_seeded:boolean}>(`SELECT
      coalesce((SELECT max(sequence) FROM climbing.changes),0)::text through,
      coalesce((SELECT array_agg(id::text ORDER BY id) FROM (SELECT id FROM climbing.outline_dirty ORDER BY id LIMIT 100000) d),'{}') marks,
      EXISTS(SELECT 1 FROM climbing.outline_watermarks WHERE scope=$1) seeded,
      EXISTS(SELECT 1 FROM climbing.outline_watermarks WHERE scope=$2) projection_seeded`,[scope,projectionScope])).rows[0]!;
    if(snapshot.seeded&&snapshot.projection_seeded&&!snapshot.marks.length&&!options.force&&!options.publishAll){await client.query('COMMIT');return result('idle',{through:snapshot.through});}
    const computeStarted=performance.now();
    const shapes=await displayedShapes(client,visibilities);
    // Old replicas may retain a source pin even when outline_shapes never had
    // a row for that empty container. Publish exactly those changed projections
    // once; later source edits and shape changes already carry normal revisions.
    const reprojected:string[]=[];
    if(snapshot.seeded&&!snapshot.projection_seeded){
      const candidates=(await client.query<{id:string;spatial:{point:unknown;footprint:unknown;precision:string;
        horizontalUncertaintyMetres:number|null;measurement?:unknown}}>(`SELECT id,state#>'{record,spatial}' spatial
        FROM climbing.records WHERE state#>>'{record,kind}' IN ('REGION','AREA','SECTOR')
        AND id IN(SELECT id FROM climbing.readable_ids($1::text[])) ORDER BY id LIMIT 50001`,[visibilities])).rows;
      if(candidates.length>50000)throw Error('Container projection migration exceeds its bound');
      for(const {id,spatial} of candidates){
        const located=shapes.has(id);
        if(spatial.precision!==(located?'APPROXIMATE':'UNKNOWN')||spatial.horizontalUncertaintyMetres!==null||
          spatial.measurement!==undefined||(!located&&(spatial.point!==null||spatial.footprint!==null)))reprojected.push(id);
      }
    }
    const stored=new Map((await client.query<{record_id:string;shape_sha256:string}>(
      'SELECT record_id,shape_sha256 FROM climbing.outline_shapes WHERE scope=$1',[scope])).rows.map(row=>[row.record_id,row.shape_sha256]));
    const added=[...shapes.keys()].filter(id=>!stored.has(id)),removed=[...stored.keys()].filter(id=>!shapes.has(id));
    const recomputed=[...shapes.keys()].filter(id=>stored.has(id)&&stored.get(id)!==shapes.get(id)!.sha256);
    // A different hash is often the same shape re-noded by a neighbour's move: compare with what was published.
    const moved=new Set(recomputed.length?(await client.query<{id:string}>(`SELECT n.id FROM
      jsonb_to_recordset($2::jsonb) n(id text,point jsonb,footprint jsonb)
      JOIN climbing.outline_shapes s ON s.scope=$1 AND s.record_id=n.id
      WHERE (s.footprint IS NULL)<>(n.footprint IS NULL) OR (s.point IS NULL)<>(n.point IS NULL)
        OR ST_Distance(ST_GeomFromGeoJSON(s.point),ST_GeomFromGeoJSON(n.point))>$3
        OR (n.footprint IS NOT NULL AND ST_HausdorffDistance(ST_GeomFromGeoJSON(s.footprint),ST_GeomFromGeoJSON(n.footprint))>$3)`,
      [scope,JSON.stringify(recomputed.map(id=>({id,point:shapes.get(id)!.point,footprint:shapes.get(id)!.footprint}))),OUTLINE_TOLERANCE_DEGREES])).rows
      .map(row=>row.id):[]);
    await client.query('COMMIT');
    const computeMs=Math.round(performance.now()-computeStarted);
    await options.afterCompute?.();
    const renoded=options.publishAll?[]:recomputed.filter(id=>!moved.has(id));
    if(options.publishAll)for(const id of recomputed)moved.add(id);
    const unchanged=options.publishAll?[...shapes.keys()].filter(id=>stored.get(id)===shapes.get(id)!.sha256):[];
    const changed=[...new Set([...added,...removed,...moved,...unchanged,...reprojected])].sort();
    let mutationId:string|null=null,bumped=0;
    await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
    if((snapshot.seeded||options.publishAll)&&changed.length){
      // Brief: one statement over the records whose shape moved. A record rewritten since the snapshot is still
      // bumped; the extra revision is harmless and its own write has already left a mark for the next pass.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      mutationId=randomUUID();
      const events=(await client.query<{sequence:string}>(`WITH updated AS (
        UPDATE climbing.records SET revision=revision+1,state=jsonb_set(state,'{record,revision}',to_jsonb(revision+1)),
          updated_at=clock_timestamp() WHERE id=ANY($3::text[]) RETURNING id,revision,state
      ) INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        SELECT id,revision,'EDIT',$1,'${DECISION}',$2,state FROM updated ORDER BY id RETURNING sequence::text`,[ACTOR,mutationId,changed])).rows;
      bumped=events.length;
      const request={operation:'RECONCILE_OUTLINES',scope,through:snapshot.through,marks:snapshot.marks.length,records:changed};
      const response={mutationId,scope,through:snapshot.through,bumped,events:events.at(-1)?.sequence??null};
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
        [ACTOR,mutationId,canonicalHash(request),JSON.stringify(response),JSON.stringify(request)]);
    }
    if(removed.length)await client.query('DELETE FROM climbing.outline_shapes WHERE scope=$1 AND record_id=ANY($2::text[])',[scope,removed]);
    // Published shapes change only with the revision that publishes them, so small re-nodings never add up to a move.
    const published=[...added,...moved,...unchanged];
    if(published.length)await client.query(`INSERT INTO climbing.outline_shapes(scope,record_id,shape_sha256,point,footprint)
      SELECT $1,n.id,n.sha256,n.point,n.footprint FROM jsonb_to_recordset($2::jsonb) n(id text,sha256 text,point jsonb,footprint jsonb)
      ON CONFLICT(scope,record_id) DO UPDATE SET shape_sha256=excluded.shape_sha256,point=excluded.point,footprint=excluded.footprint`,
      [scope,JSON.stringify(published.map(id=>({id,...shapes.get(id)!})))]);
    if(renoded.length)await client.query(`UPDATE climbing.outline_shapes s SET shape_sha256=n.sha256
      FROM unnest($2::text[],$3::text[]) n(id,sha256) WHERE s.scope=$1 AND s.record_id=n.id`,
      [scope,renoded,renoded.map(id=>shapes.get(id)!.sha256)]);
    await client.query(`INSERT INTO climbing.outline_watermarks(scope,sequence) VALUES($1,$2)
      ON CONFLICT(scope) DO UPDATE SET sequence=excluded.sequence,reconciled_at=clock_timestamp()`,[scope,snapshot.through]);
    if(!snapshot.projection_seeded)await client.query('INSERT INTO climbing.outline_watermarks(scope,sequence) VALUES($1,$2)',[projectionScope,snapshot.through]);
    // Only the marks the snapshot saw: one made during the compute stays and causes the next pass.
    if(snapshot.marks.length)await client.query('DELETE FROM climbing.outline_dirty WHERE id=ANY($1::bigint[])',[snapshot.marks]);
    await client.query('COMMIT');
    return result(snapshot.seeded?'reconciled':'seeded',{marks:snapshot.marks.length,bumped,
      added:added.length,removed:removed.length,moved:moved.size+unchanged.length,reprojected:reprojected.length,renoded:renoded.length,
      through:snapshot.through,mutationId,computeMs});
  }catch(error){
    await client.query('ROLLBACK').catch(()=>undefined);throw error;
  }finally{
    if(locked)await client.query(`SELECT pg_advisory_unlock(${LOCK})`).catch((error:Error)=>{broken=error;});
    client.release(broken);
  }
}

export type OutlineSchedule={
  /** Wait this long after the newest mark, so one delivery's writes are reconciled together. */
  debounceMs:number;
  /** Start passes at most this often while marks keep arriving. */
  spacingMs:number;
  /** Never leave a mark unreconciled for longer than this, however long a burst lasts. */
  maxWaitMs:number;
  /** How often to look for marks (one small query). */
  pollMs:number;
};
export const OUTLINE_SCHEDULE:OutlineSchedule={debounceMs:30_000,spacingMs:120_000,maxWaitMs:300_000,pollMs:30_000};

/** When the next pass is due, in milliseconds from now (0 or less: now), or null when there is nothing to do. */
export function outlinePassDue(schedule:OutlineSchedule,pending:{seeded:boolean;marks:number;oldestMs:number;newestMs:number},sinceLastStartMs:number){
  if(!pending.seeded)return 0;
  if(!pending.marks)return null;
  return Math.max(Math.min(schedule.debounceMs-pending.newestMs,schedule.maxWaitMs-pending.oldestMs),schedule.spacingMs-sinceLastStartMs);
}

/** Background reconciler for one owner process. Marks are read from the database, so writes from operator
 * containers are picked up too. Passes never overlap, and the heavy compute runs outside the write lock. One pass
 * also runs a debounce after start, marks or not, so a release that changes how outlines are drawn republishes
 * exactly the outlines it changed. */
export function startOutlineReconciler(pool:Pool,options:{schedule?:OutlineSchedule;scope?:readonly Visibility[];
  onPass?:(pass:OutlineReconciliation)=>void;onError?:(error:unknown)=>void}={}){
  const schedule=options.schedule??OUTLINE_SCHEDULE,visibilities=options.scope??REPLICA_OUTLINE_SCOPE,scope=outlineScopeKey(visibilities);
  const onPass=options.onPass??(pass=>{if(pass.outcome!=='idle')console.log(JSON.stringify({event:'climbing-outline-reconciled',...pass}));});
  const onError=options.onError??(error=>console.error(JSON.stringify({event:'climbing-outline-reconcile-retained-for-retry',
    reason:error instanceof Error?error.constructor.name+': '+error.message.slice(0,200):'unknown'})));
  let stopped=false,timer:ReturnType<typeof setTimeout>|undefined,pending:Promise<void>|undefined,lastStart=-Infinity,failures=0;
  let startup=true;const startedAt=performance.now();
  const step=async()=>{
    let wait=schedule.pollMs;
    try{
      const state=(await pool.query<{seeded:boolean;marks:number;oldest_ms:number|null;newest_ms:number|null}>(`SELECT
        EXISTS(SELECT 1 FROM climbing.outline_watermarks WHERE scope=$1) seeded,count(*)::int marks,
        (extract(epoch FROM clock_timestamp()-min(marked_at))*1000)::float8 oldest_ms,
        (extract(epoch FROM clock_timestamp()-max(marked_at))*1000)::float8 newest_ms FROM climbing.outline_dirty`,[scope])).rows[0]!;
      const marked=outlinePassDue(schedule,{seeded:state.seeded,marks:state.marks,oldestMs:state.oldest_ms??0,newestMs:state.newest_ms??0},
        performance.now()-lastStart);
      const started=startup?schedule.debounceMs-(performance.now()-startedAt):null;
      const due=marked===null?started:started===null?marked:Math.min(marked,started);
      if(due!==null&&due<=0){
        lastStart=performance.now();
        const pass=await reconcileOutlines(pool,{scope:visibilities,force:startup});onPass(pass);
        if(pass.outcome!=='busy')startup=false;
        // Marks made during the pass are looked at again at once; the spacing decides when they run.
        wait=pass.outcome==='busy'?schedule.pollMs:0;
      }else if(due!==null)wait=due;
      failures=0;
    }catch(error){
      // A pass that keeps failing is retried less and less often (one poll doubling to 10 min), never in a tight loop.
      failures++;onError(error);wait=Math.min(600_000,schedule.pollMs*2**(failures-1));
    }
    if(!stopped){timer=setTimeout(()=>{pending=step();},Math.max(0,wait));timer.unref();}
  };
  pending=step();
  return async()=>{stopped=true;if(timer)clearTimeout(timer);await pending;};
}
