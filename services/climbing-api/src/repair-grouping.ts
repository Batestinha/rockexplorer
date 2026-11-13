import type {Pool} from 'pg';
import {z} from 'zod';
import {assertClimbingGraph} from '../../../dist/climbing/model.js';
import {RecordStateSchema,canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';
import {canonicalHash} from './canonical-hash.js';
import {outlinesMayChange,markOutlinesDirty} from './sector-outlines.js';

/** The old grouper normalized generated container precision to UNKNOWN without
 * moving its point or changing evidence. That normalization does not prevent
 * repairing an unrelated parent change; every measurement remains untouched. */
export function sameGroupingMeasurement(before:RecordState,after:RecordState){
  const a=before.record,b=after.record;
  if(canonicalValue(a.spatial)===canonicalValue(b.spatial))return true;
  return a.kind===b.kind&&['REGION','AREA','SECTOR'].includes(a.kind)&&a.generated&&b.generated&&
    a.spatial.precision==='APPROXIMATE'&&b.spatial.precision==='UNKNOWN'&&
    canonicalValue({...a.spatial,precision:'UNKNOWN'})===canonicalValue(b.spatial);
}

/** Restore only the proven unrelated membership changes of one retained source
 * mutation. Current human work, evidence, aliases and the original event remain
 * intact. The operator names both the bad mutation and the repair identity. */
export async function repairAutomaticGrouping(pool:Pool,sourceMutation:string,mutationId:string){
  z.string().uuid().parse(sourceMutation);z.string().uuid().parse(mutationId);
  const actor='service:rockexplorer:grouping-repair',request={operation:'REPAIR_UNRELATED_GROUPING',algorithm:2,sourceMutation},sha=canonicalHash(request);
  const db=await pool.connect();
  try{
    await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='30s'");
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const receipt=(await db.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor,mutationId])).rows[0];
    if(receipt){if(receipt.request_sha256!==sha)throw Error('Grouping repair identity already used');
      await db.query('COMMIT');return {...receipt.response,replayed:true};}
    const events=(await db.query(`SELECT c.record_id,c.sequence,c.actor,c.state,
      (SELECT p.state#>>'{record,visibility}' FROM climbing.changes p WHERE p.record_id=(
        SELECT b.state#>>'{record,parentId}' FROM climbing.changes b WHERE b.record_id=c.record_id AND b.sequence<c.sequence ORDER BY b.sequence DESC LIMIT 1)
        AND p.sequence<c.sequence ORDER BY p.sequence DESC LIMIT 1) former_parent_visibility,
      (SELECT p.state FROM climbing.changes p WHERE p.record_id=c.record_id AND p.sequence<c.sequence ORDER BY p.sequence DESC LIMIT 1) before,
      EXISTS(SELECT 1 FROM climbing.changes p WHERE p.record_id=c.record_id AND p.sequence>c.sequence
        AND p.state#>>'{record,parentId}' IS DISTINCT FROM c.state#>>'{record,parentId}') later_parent_change
      FROM climbing.changes c WHERE c.mutation_id=$1 ORDER BY c.sequence`,[sourceMutation])).rows;
    if(!events.length||events.some(e=>e.actor!=='service:rockingest'))throw Error('A retained Rockingest mutation is required');
    const rows=(await db.query('SELECT state FROM climbing.records ORDER BY id LIMIT 50001')).rows;
    if(rows.length>50_000)throw Error('Grouping repair exceeds its graph bound');
    const current=new Map(rows.map(row=>{const s=RecordStateSchema.parse(row.state);return [s.record.id,s] as const;})),changed=new Map<string,RecordState>();
    const created=new Set<string>(events.filter(e=>!e.before).map(e=>e.record_id));
    const restored:{id:string;from:string;to:string;originalSequence:string}[]=[],skipped:{id:string;reason:string}[]=[];
    for(const event of events){
      if(!event.before)continue;
      const before=RecordStateSchema.parse(event.before),after=RecordStateSchema.parse(event.state),state=current.get(event.record_id)!;
      const from=after.record.parentId,to=before.record.parentId,parent=to?current.get(to):undefined;
      // This legacy repair proves the old privacy split from immutable events,
      // never from current records (which are all public).
      const legacyRank:Record<string,number>={PUBLIC:0,MEMBERS:1,PRIVATE:2};
      if(!from||!to||from===to||!created.has(from)||!parent||
        (legacyRank[event.former_parent_visibility]??2)>=(legacyRank[event.before.record.visibility]??0)||
        canonicalValue(before.contributions)!==canonicalValue(after.contributions)||
        !sameGroupingMeasurement(before,after))continue;
      if(event.later_parent_change||state.record.parentId!==from||
        canonicalValue(state.corrections.parentId)!==canonicalValue(after.corrections.parentId)||
        canonicalValue(state.record.grouping)!==canonicalValue(after.record.grouping)||
        canonicalValue(state.record.spatial)!==canonicalValue(after.record.spatial)||parent.record.stage==='ARCHIVED'){
        skipped.push({id:state.record.id,reason:'Subsequent membership or parent lifecycle changed'});continue;
      }
      const corrections={...state.corrections};delete corrections.parentId;
      if(Object.hasOwn(before.corrections,'parentId'))corrections.parentId=to;
      changed.set(state.record.id,{...state,corrections,derivations:{...state.derivations,parentId:to},
        record:{...state.record,parentId:to,revision:state.record.revision+1}});
      restored.push({id:state.record.id,from,to,originalSequence:String(event.sequence)});
    }
    if(!restored.length)throw Error('No unchanged unrelated membership is eligible for repair');
    const retired:string[]=[];
    for(let more=true;more;){
      more=false;const graph=new Map([...current,...changed]);
      for(const id of created){
        const state=graph.get(id);if(!state||state.record.stage==='ARCHIVED'||!state.generatedByOwner||
          !['SECTOR','AREA','REGION'].includes(state.record.kind)||state.contributions.length||state.record.media.length||
          state.record.establishment.length||Object.keys(state.corrections).length)continue;
        const used=[...graph.values()].some(({record:r})=>r.stage!=='ARCHIVED'&&(r.parentId===id||r.sectorId===id||r.sectorIds.includes(id)));
        if(used)continue;
        changed.set(id,{...state,derivations:{...state.derivations,stage:'ARCHIVED'},
          record:{...state.record,stage:'ARCHIVED',revision:current.get(id)!.record.revision+1}});
        retired.push(id);more=true;
      }
    }
    const outlinesDirty=outlinesMayChange(current,changed);
    assertClimbingGraph([...new Map([...current,...changed]).values()].map(s=>s.record));
    let through:string|null=null;
    for(const [id,state] of changed){
      await db.query('UPDATE climbing.records SET revision=$2,state=$3,updated_at=clock_timestamp() WHERE id=$1',[id,state.record.revision,JSON.stringify(state)]);
      through=(await db.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        VALUES($1,$2,'EDIT',$3,$4,$5,$6) RETURNING sequence::text`,[id,state.record.revision,actor,'repair:'+sourceMutation,mutationId,JSON.stringify(state)])).rows[0].sequence;
    }
    if(outlinesDirty)await markOutlinesDirty(db,mutationId);
    const response={mutationId,sourceMutation,restored,retired,skipped,invalidated:changed.size,through,replayed:false};
    await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor,mutationId,sha,JSON.stringify(response),JSON.stringify(request)]);
    await db.query('COMMIT');return response;
  }catch(error){await db.query('ROLLBACK').catch(()=>undefined);throw error;}finally{db.release();}
}
