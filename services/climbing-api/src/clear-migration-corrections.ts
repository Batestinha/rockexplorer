import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {EditableRecordFieldsSchema,RecordIdSchema} from '../../../dist/climbing/model.js';
import {RecordStateSchema,editRecord,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';
import {ClimbingStore} from './store.js';
import {canonicalHash} from './canonical-hash.js';

/** Correction provenance (e7 ruling 2026-11-21, quality's trace of 56 "Purgatório & Encosta" climbs held on
 * human_relationship_conflict): the producer treats an owner `corrections` value as a person's edit, but a migration or an
 * owner service wrote these. This clears named correction fields ONLY when the change log proves that a migration or a
 * service, never a person, last set each one. Preview (read-only, a plan hash over every entry with its setter and the
 * record before/after); apply recomputes the plan, requires the same hash, and drops the fields through the editor's own
 * reset path, under its own actor. The change log keeps every old value. */
export const CORRECTION_PROVENANCE_ACTOR='service:rockexplorer:correction-provenance';
const machine=(actor:string)=>actor.startsWith('migration:')||actor.startsWith('service:');
const Field=EditableRecordFieldsSchema.keyof();
export const ClearPlanInputSchema=z.array(z.object({id:RecordIdSchema,fields:z.array(Field).min(1).max(16)}).strict()).min(1).max(100);
type Entry=z.infer<typeof ClearPlanInputSchema>[number];
/** `<id>:<field>+<field>,<id>:<field>…` */
export function parseClearPlan(raw:string):Entry[]{
  return ClearPlanInputSchema.parse(raw.split(',').map(part=>{const [id,fields]=part.split(':');return {id,fields:(fields??'').split('+').filter(Boolean)};}));
}

async function planOf(client:Pick<PoolClient,'query'>,mutationId:string,input:readonly Entry[]){
  const entries=[];
  for(const {id,fields} of input){
    const row=(await client.query('SELECT id,state FROM climbing.records WHERE id=coalesce((SELECT record_id FROM climbing.aliases WHERE alias=$1),$1)',[id])).rows[0];
    if(!row)throw Error('Record unavailable: '+id);
    const state=RecordStateSchema.parse(row.state) as RecordState;
    // Who last set each field's correction value: the change log, in order (a value equal to the previous is no change).
    const changes=(await client.query('SELECT sequence,actor,created_at,state->\'corrections\' corrections FROM climbing.changes WHERE record_id=$1 ORDER BY sequence',[row.id])).rows;
    const setters:Record<string,{actor:string;sequence:number;at:string}>={};
    for(const field of fields){
      if(!Object.hasOwn(state.corrections,field))throw Error(`No ${field} correction on ${row.id}`);
      let previous:string|undefined,setter:typeof setters[string]|undefined;
      for(const change of changes){const value=JSON.stringify((change.corrections??{})[field]);
        if(value!==previous){if(value!==undefined)setter={actor:change.actor,sequence:Number(change.sequence),at:new Date(change.created_at).toISOString()};previous=value;}}
      if(!setter||JSON.stringify((state.corrections as Record<string,unknown>)[field])!==previous)throw Error(`The change log does not explain ${row.id}'s ${field} correction`);
      if(!machine(setter.actor))throw Error(`${row.id}'s ${field} correction was set by ${setter.actor}, not a migration or service: never cleared here`);
      setters[field]=setter;
    }
    // The editor's own checks, dry-run on every entry, so preview and apply refuse the whole plan BEFORE any write
    // (2026-11-22: Purgatório had no current source value; the record-by-record apply had already cleared 3 of 4).
    try{editRecord(state,{mutationId,expectedRevision:state.record.revision,patch:{},reset:fields as never});}
    catch(error){throw Error(`The editor would refuse ${row.id}: ${error instanceof Error?error.message:String(error)}`);}
    const corrections=Object.fromEntries(Object.entries(state.corrections).filter(([k])=>!fields.includes(k as never)));
    const before=resolveRecordState(state),after=resolveRecordState({...state,corrections} as RecordState);
    const changed=[...new Set([...Object.keys(before),...Object.keys(after)])]
      .filter(k=>k!=='revision'&&JSON.stringify((before as Record<string,unknown>)[k])!==JSON.stringify((after as Record<string,unknown>)[k]));
    // The stored revision: resolveRecordState answers the NEXT one (revision + 1), which the editor would refuse.
    entries.push({id:row.id,name:before.name,kind:before.kind,revision:state.record.revision,fields:[...fields].sort(),setters,
      resolvedChanges:Object.fromEntries(changed.map(k=>[k,{before:(before as Record<string,unknown>)[k],after:(after as Record<string,unknown>)[k]}]))});
  }
  return {mutationId,entries,planHash:canonicalHash({mutationId,entries})};
}

export async function clearMigrationCorrections(pool:Pool,mode:'preview'|'apply',mutationId:string,input:readonly Entry[],expectedPlanHash?:string){
  z.string().uuid().parse(mutationId);
  if(mode==='preview'){
    const client=await pool.connect();
    // A refused plan must not hand the pool a connection still inside this read-only transaction (r2110 pass 2: the next
    // user's DELETE failed 'read-only transaction').
    try{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const plan=await planOf(client,mutationId,input);await client.query('ROLLBACK');
      return {mode,...plan};}catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  const plan=await planOf(pool,mutationId,input);
  if(plan.planHash!==z.string().regex(/^[a-f0-9]{64}$/u).parse(expectedPlanHash))throw Error('The plan changed since its preview: preview again');
  const store=new ClimbingStore(pool),actor={id:CORRECTION_PROVENANCE_ACTOR,decisionId:'e7:correction-provenance-20261121:'+mutationId},results=[];
  for(const entry of plan.entries){
    const h=canonicalHash([mutationId,entry.id]),perRecord=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
    const receipt=await store.edit(actor,entry.id,{mutationId:perRecord,expectedRevision:entry.revision,patch:{},reset:entry.fields as never});
    results.push({id:entry.id,revision:receipt.record.revision,cleared:entry.fields});
  }
  return {mode,planHash:plan.planHash,results};
}
