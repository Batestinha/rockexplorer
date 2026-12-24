import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {canonicalValue,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';
import {isLegacyContribution,legacySourceId} from '../../../dist/climbing/obsolete.js';
import type {Obsolete} from '../../../dist/climbing/model.js';

/** Obsolete records (user decision 2026-11-19): records the retired raw-fact pipeline left behind stay visible, marked
 * "obsolete, awaiting an update", until a current delivery replaces them. This pass is the LEGACY_PIPELINE half: it runs
 * by itself (no operator step), writes only the records whose mark really changes, and clears marks the moment the
 * record is no longer legacy-only. Producer announcements (PRODUCER_UPDATE) are the store's climbObsoleteNotice. */
export const OBSOLETE_RECORDS_ACTOR='service:rockexplorer:obsolete-records';
export const OBSOLETE_RECORDS_DECISION='rockexplorer.obsolete-records.v1';
export const CLIMB_OBSOLETE_ACTOR='service:rockingest:climb-obsolete';
/** A refused producer notice: 400 for a malformed one, 409 when an id is a merged alias (the whole batch is refused). */
export class ClimbObsoleteRefusal extends Error{
  constructor(readonly code:string,readonly status:400|409=409,readonly detail:Record<string,unknown>={}){super(code);this.name='ClimbObsoleteRefusal';}
}

/** CLIMBING_OBSOLETE_RECORDS turns the writers on. Every reader must accept `record.obsolete` first: both apps' vendored
 * core and Rockingest's schema copy (docs/climbing-core.md, "Obsolete records", flip check). The value names who checked. */
export function obsoleteRecordsEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_OBSOLETE_RECORDS??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_OBSOLETE_RECORDS must be off, or on:readers-checked:<who/when> after the flip check');
}

const legacyOnly=(state:RecordState)=>{
  const active=state.contributions.filter(c=>!c.withdrawn);
  return !state.createdByHuman&&state.record.stage!=='ARCHIVED'&&active.length>0&&active.every(c=>isLegacyContribution(c.key));
};
const legacySources=(state:RecordState)=>[...new Set(state.contributions.filter(c=>!c.withdrawn).map(legacySourceId))].sort().slice(0,64);

/** Guide indexes are projected directly by the owner. Unlike a climb_heads
 * delivery, a guide climb references live parents without copying their fields.
 * Follow the resolved hierarchy after corrections and merges on each pass. */
export function guideContext(states:ReadonlyMap<string,RecordState>):Set<string>{
  const ids=new Set<string>();
  for(const [id,state] of states){
    const r=state.record;
    if(!['PROBLEM','ROUTE','PITCH'].includes(r.kind)||state.pendingCompletion||state.reviewHold||
      r.stage==='ARCHIVED'||r.obsolete?.reason==='PRODUCER_UPDATE'||
      !state.contributions.some(c=>!c.withdrawn&&c.key.startsWith('guide_index:')))continue;
    let current:string|null=id;
    while(current&&!ids.has(current)){
      const node:RecordState|undefined=states.get(current);
      if(!node||node.record.stage==='ARCHIVED'||node.pendingCompletion||node.reviewHold)break;
      ids.add(current);
      current=node.record.parentId;
    }
  }
  return ids;
}

export type ObsoletePlanEntry={id:string;kind:string;name:string;change:'MARKED'|'CLEARED'|'SOURCES'};
/** Which records the retired pipeline alone still holds, among those no current delivery uses (`used`: every record a
 * climb's latest UPSERT carried or referenced). People's own records are never obsolete; people's edits keep the mark. */
export function planObsoleteRecords(states:ReadonlyMap<string,RecordState>,used:ReadonlySet<string>,now:string,confirmed:ReadonlySet<string>=new Set()){
  const guide=guideContext(states);
  const changed=new Map<string,RecordState>(),entries:ObsoletePlanEntry[]=[];
  for(const [id,state] of states){
    const want=legacyOnly(state)&&!used.has(id)&&!guide.has(id)&&!confirmed.has(id),had=state.derivations?.obsolete;
    const sourceIds=want?legacySources(state):[];
    if(!want&&!had)continue;
    if(want&&had?.reason==='LEGACY_PIPELINE'&&canonicalValue(had.sourceIds)===canonicalValue(sourceIds))continue;
    const {obsolete:_previous,...rest}=state.derivations??{};
    const mark:Obsolete|undefined=want?{reason:'LEGACY_PIPELINE',since:had?.reason==='LEGACY_PIPELINE'?had.since:now,sourceIds}:undefined;
    const derivations={...rest,...(mark?{obsolete:mark}:{})};
    const {derivations:_old,...base}=state;
    const next:RecordState={...base,...(Object.keys(derivations).length?{derivations}:{})};
    // A warning change must not re-materialize unrelated field defaults on older records.
    const {obsolete:_oldMark,...record}=state.record;
    const updated=resolveRecordState(next).obsolete;
    const resolved={...next,record:{...record,...(updated?{obsolete:updated}:{})}};
    if(canonicalValue(resolved)===canonicalValue(state))continue;
    changed.set(id,{...resolved,record:{...resolved.record,revision:state.record.revision+1}});
    entries.push({id,kind:state.record.kind,name:state.record.name,change:!want?'CLEARED':had?'SOURCES':'MARKED'});
  }
  return {changed,entries:entries.sort((a,b)=>a.kind.localeCompare(b.kind)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id))};
}

/** One mutation identity per (source, climb, producer generation): the same announcement applies once, ever. */
export function climbObsoleteMutationId(sourceId:string,climbId:string,producerGeneration:string){
  const h=createHash('sha256').update(JSON.stringify(['rocksuite.climb-obsolete.v1',sourceId,climbId,producerGeneration])).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
}

export type ObsoleteRecordsPass={mutationId:string|null;through:string;entries:ObsoletePlanEntry[];guidePlan?:string};
type Runner={obsoleteRecords(options:{apply:boolean}):Promise<ObsoleteRecordsPass>};
/** Runs a minute after start, then every ten minutes when anything was written since the last pass. A failure is
 * logged and retried on the next tick; it never stops the service or its start-up. */
export function startObsoleteRecords(pool:Pool,store:Runner,options:{initialDelayMs?:number;intervalMs?:number;
  onPass?:(pass:ObsoleteRecordsPass)=>void;onError?:(error:unknown)=>void}={}){
  let seen:string|null=null,timer:NodeJS.Timeout|undefined,stopped=false;
  const onPass=options.onPass??(pass=>{if(pass.mutationId)console.log(JSON.stringify({event:'climbing-obsolete-records',mutationId:pass.mutationId,
    changes:pass.entries.reduce<Record<string,number>>((o,e)=>(o[e.change]=(o[e.change]??0)+1,o),{})}));});
  const onError=options.onError??(error=>console.error(JSON.stringify({event:'climbing-obsolete-records-retained-for-retry',
    reason:error instanceof Error?error.constructor.name+': '+error.message.slice(0,200):'unknown'})));
  const tick=async()=>{
    try{
      const through=String((await pool.query('SELECT coalesce(max(sequence),0)::text value FROM climbing.changes')).rows[0].value);
      if(through!==seen){const pass=await store.obsoleteRecords({apply:true});seen=pass.mutationId?null:pass.through;onPass(pass);}
    }catch(error){onError(error);}
    finally{if(!stopped)timer=setTimeout(()=>void tick(),options.intervalMs??600_000);}
  };
  timer=setTimeout(()=>void tick(),options.initialDelayMs??60_000);
  return {stop(){stopped=true;if(timer)clearTimeout(timer);}};
}
