import type {Pool} from 'pg';
import {z} from 'zod';
import {assertClimbingGraph,PARENT_KINDS} from '../../../dist/climbing/model.js';
import {RecordStateSchema,canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';
import {canonicalHash} from './canonical-hash.js';
import {completePhysicalHierarchy} from './physical-hierarchy.js';
import {outlinesMayChange,markOutlinesDirty} from './sector-outlines.js';

/** Repair the former nested-container allowance. Keep every identity, source
 * claim and event. A container moves to its nearest correctly typed ancestor;
 * missing historical levels get unlocated organizational context. */
export function strictContainerHierarchy(current:ReadonlyMap<string,RecordState>){
  const next=new Map(current);
  for(const [id,state] of current){
    const record=state.record;if(!['REGION','AREA','SECTOR'].includes(record.kind))continue;
    let parent=record.parentId?current.get(record.parentId)?.record:undefined;
    if(record.parentId&&!parent)throw Error('Missing historical container parent');
    const seen=new Set([id]);let visibility=record.visibility;
    const rank={PUBLIC:0,MEMBERS:1,PRIVATE:2};
    while(parent&&!PARENT_KINDS[record.kind].includes(parent.kind)){
      if(seen.has(parent.id))throw Error('Historical container cycle');seen.add(parent.id);
      if(rank[parent.visibility]>rank[visibility])visibility=parent.visibility;
      parent=parent.parentId?current.get(parent.parentId)?.record:undefined;
    }
    const parentId=record.kind==='REGION'?null:parent?.id??null;
    if(parentId!==record.parentId||visibility!==record.visibility)next.set(id,{...state,
      corrections:{...state.corrections,parentId,...(visibility!==record.visibility?{visibility}:{})},
      record:{...record,parentId,visibility}});
  }
  const identity=(kind:string,parts:readonly string[])=>{
    const hash=canonicalHash(['strict-container-hierarchy-v1',kind,...parts]);
    return `${hash.slice(0,8)}-${hash.slice(8,12)}-5${hash.slice(13,16)}-a${hash.slice(17,20)}-${hash.slice(20,32)}`;
  };
  for(const [id,state] of completePhysicalHierarchy(next,identity,true))next.set(id,state);
  const changed=new Map<string,RecordState>();
  for(const [id,state] of next)if(canonicalValue(state)!==canonicalValue(current.get(id)))
    changed.set(id,{...state,record:{...state.record,revision:(current.get(id)?.record.revision??0)+1}});
  assertClimbingGraph([...new Map([...current,...changed]).values()].map(s=>s.record));
  return changed;
}

export async function repairContainerHierarchy(pool:Pool,mutationId:string){
  z.string().uuid().parse(mutationId);
  const actor='service:rockexplorer:container-hierarchy-repair',request={operation:'STRICT_CONTAINER_HIERARCHY',algorithm:1},sha=canonicalHash(request);
  const db=await pool.connect();
  try{
    await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='30s'");
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const prior=(await db.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor,mutationId])).rows[0];
    if(prior){if(prior.request_sha256!==sha)throw Error('Hierarchy repair identity already used');await db.query('COMMIT');return {...prior.response,replayed:true};}
    const rows=(await db.query('SELECT state FROM climbing.records ORDER BY id LIMIT 50001')).rows;
    if(rows.length>50_000)throw Error('Hierarchy repair exceeds its graph bound');
    const current=new Map(rows.map(row=>{const state=RecordStateSchema.parse(row.state);return [state.record.id,state] as const;}));
    const changed=strictContainerHierarchy(current),repairs=[];
    for(const [id,state] of changed){
      const before=current.get(id)?.record;
      if(!before||before.parentId!==state.record.parentId)repairs.push({id,kind:state.record.kind,name:state.record.name,
        from:before?.parentId??null,to:state.record.parentId,created:!before});
      await db.query(`INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)
        ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,state=excluded.state,updated_at=clock_timestamp()`,[id,state.record.revision,JSON.stringify(state)]);
      if(!before)await db.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$1)',[id]);
      await db.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,state.record.revision,before?'EDIT':'CREATE',actor,'user:strict-container-levels',mutationId,JSON.stringify(state)]);
    }
    if(outlinesMayChange(current,changed))await markOutlinesDirty(db,mutationId);
    const response={mutationId,repairs,invalidated:changed.size,replayed:false};
    await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor,mutationId,sha,JSON.stringify(response),JSON.stringify(request)]);
    await db.query('COMMIT');return response;
  }catch(error){await db.query('ROLLBACK').catch(()=>undefined);throw error;}finally{db.release();}
}
