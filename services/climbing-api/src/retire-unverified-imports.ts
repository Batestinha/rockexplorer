import type {Pool} from 'pg';
import {z} from 'zod';
import {isClimbComplete} from '../../../dist/climbing/climb-delivery.js';
import {mediaForRecord} from '../../../dist/climbing/published-media.js';
import {characteristicReferences} from '../../../dist/climbing/characteristics.js';
import {ropedReferences} from '../../../dist/climbing/roped-records.js';
import {isClimb} from '../../../dist/climbing/roped-model.js';
import {canonicalValue,resolveRecordState,withCompletionHold,type RecordState,type Contribution} from '../../../dist/climbing/record-state.js';
import type {ClimbingRecord,RecordFields} from '../../../dist/climbing/model.js';
import {ClimbingStore} from './store.js';
import {canonicalHash} from './canonical-hash.js';

/** Contribution keys of the retired raw-fact pipeline. `rocksuite:` keys belong to the producer, which withdraws
 * its own incomplete climbs (PENDING_COMPLETION); this operator never touches them. */
const LEGACY_PREFIXES=['climbing_ingest:','source_context:','source_topology:','source_access:','source_whereabouts:'];
const legacyKey=(key:string)=>LEGACY_PREFIXES.some(prefix=>key.startsWith(prefix));
const live=(s:RecordState|undefined):s is RecordState=>Boolean(s&&s.record.stage!=='ARCHIVED');
const activeLegacy=(s:RecordState)=>s.contributions.filter(c=>!c.withdrawn&&legacyKey(c.key));
/** Anything beyond the retired pipeline keeps a record: people, other sources, the current producer. */
const independent=(s:RecordState)=>s.createdByHuman||Object.keys(s.corrections).length>0||s.contributions.some(c=>!c.withdrawn&&!legacyKey(c.key));
const CONTAINERS=new Set(['REGION','AREA','SECTOR','BOULDER','CLIFF']);
function sourceOf(c:Contribution){
  const match=/^(?:source_(?:context|topology|access|whereabouts):)?climbing_ingest:([0-9a-f-]{36}):/u.exec(c.key);
  return match?.[1]??c.fields.sources[0]?.sourceId??'unknown';
}
function references(r:ClimbingRecord):string[]{
  return [r.parentId,r.variantOfId,r.sectorId,r.parkingId,...r.sectorIds,...r.segmentIds,...ropedReferences(r),...characteristicReferences(r),
    ...(r.climb?[r.climb.rockId,r.climb.sectorId,r.climb.areaId,r.climb.regionId,r.climb.routeId]:[])].filter((id):id is string=>Boolean(id));
}
/** Complete under delivery rules 5, as far as the owner can see: nothing missing, nothing pending, a physical rock. */
function completeClimb(r:ClimbingRecord,graph:ReadonlyMap<string,ClimbingRecord>){
  const rock=r.climb?.rockId?graph.get(r.climb.rockId):undefined;
  return isClimbComplete({...r,media:mediaForRecord(r,graph)})&&r.climb?.ownership!=='SECTOR'&&
    Boolean(rock&&['BOULDER','CLIFF'].includes(rock.kind)&&r.parentId===rock.id);
}
const withdrawLegacy=(s:RecordState):RecordState=>({...s,contributions:s.contributions.map(c=>!c.withdrawn&&legacyKey(c.key)?{...c,withdrawn:true,revision:c.revision+1}:c)});

export type RetirementCategory='climbsHeld'|'approachesWithdrawn'|'segmentsWithdrawn'|'ownerExtensionsArchived'|'containersReleased'|'accessReleased';
/** The older pipeline's imports leave both apps until a complete delivery brings them back (user decision 2026-11-18):
 * incomplete climbs are hidden with their people's work kept, unchecked approach geometry and the owner's
 * extensions on imported approaches are withdrawn, and context no remaining climb or person uses is released. */
export function planUnverifiedImportRetirement(states:ReadonlyMap<string,RecordState>,mutationId:string){
  const graph=new Map([...states].map(([id,s])=>[id,s.record]));
  const held=new Set<string>(),geometry=new Set<string>(),extensions=new Set<string>(),skippedHuman=new Set<string>();
  for(const [id,s] of states){
    if(!live(s)||!activeLegacy(s).length||s.contributions.some(c=>!c.withdrawn&&c.key.startsWith('rocksuite:')))continue;
    const r=s.record;
    if(isClimb(r.kind)){if(!completeClimb(r,graph))held.add(id);continue;}
    if(r.kind==='PATH_SEGMENT'||r.kind==='APPROACH'&&r.segmentIds.length){
      // No legacy geometry has a ledger-backed Valhalla comparison. Geometry people edited is theirs and stays.
      if(independent(s))skippedHuman.add(id);else geometry.add(id);
    }
  }
  // Owner extensions on imported approaches are owner-drawn, unchecked geometry.
  for(const s of states.values()){
    const terminal=s.derivations?.approachTerminal,extensionId=terminal?.extensionId;
    if(!live(s)||s.record.kind!=='APPROACH'||!extensionId||!s.contributions.some(c=>!c.withdrawn))continue;
    const extension=states.get(extensionId);
    if(live(extension)&&extension.generatedByOwner&&!extension.createdByHuman&&!Object.keys(extension.corrections).length&&!extension.contributions.length)
      extensions.add(extensionId);
  }
  // What stays visible and independent keeps everything it refers to.
  const leaving=new Set([...held,...geometry,...extensions]),kept=new Set<string>();
  const keep=(id:string)=>{if(kept.has(id))return;kept.add(id);const r=graph.get(id);if(r)for(const ref of references(r))keep(ref);};
  for(const [id,s] of states)if(live(s)&&!leaving.has(id)&&(isClimb(s.record.kind)||independent(s))&&
    !['PARKING','APPROACH','PATH_SEGMENT'].includes(s.record.kind))keep(id);
  const released=new Set<string>(),access=new Set<string>();
  for(const [id,s] of states)if(live(s)&&!leaving.has(id)&&!kept.has(id)&&CONTAINERS.has(s.record.kind)&&activeLegacy(s).length&&!independent(s))released.add(id);
  const visibleSector=(id:string|null)=>Boolean(id&&live(states.get(id))&&!released.has(id));
  for(const [id,s] of states){
    if(!live(s)||leaving.has(id)||released.has(id)||!activeLegacy(s).length||independent(s))continue;
    if(s.record.kind==='APPROACH'&&!visibleSector(s.record.sectorId))access.add(id);
    if(s.record.kind==='PARKING'&&!s.record.sectorIds.some(visibleSector))access.add(id);
  }
  const changed=new Map<string,RecordState>(),entries:{id:string;kind:string;name:string|null;sourceId:string;category:RetirementCategory}[]=[];
  const put=(id:string,next:RecordState,category:RetirementCategory)=>{
    const before=states.get(id)!,resolved={...next,record:resolveRecordState(next)};
    if(canonicalValue(resolved)===canonicalValue(before))return;
    changed.set(id,{...resolved,record:{...resolved.record,revision:before.record.revision+1}});
    const legacy=activeLegacy(before)[0];
    entries.push({id,kind:before.record.kind,name:before.record.name,sourceId:legacy?sourceOf(legacy):'owner',category});
  };
  for(const id of held)put(id,withCompletionHold(withdrawLegacy(states.get(id)!),{requestId:mutationId}),'climbsHeld');
  for(const id of geometry){const s=withdrawLegacy(states.get(id)!);s.generatedByOwner=false;delete s.derivations;
    put(id,s,states.get(id)!.record.kind==='APPROACH'?'approachesWithdrawn':'segmentsWithdrawn');}
  for(const id of [...released,...access]){const s=withdrawLegacy(states.get(id)!);s.generatedByOwner=false;delete s.derivations;
    put(id,s,released.has(id)?'containersReleased':'accessReleased');}
  for(const id of extensions){const s=states.get(id)!;
    put(id,{...s,derivations:{...s.derivations,stage:'ARCHIVED'} as RecordFields},'ownerExtensionsArchived');}
  // An imported approach that stays loses the owner's extension from its walk.
  for(const s of states.values()){
    const terminal=s.derivations?.approachTerminal;
    if(!terminal?.extensionId||!extensions.has(terminal.extensionId)||changed.has(s.record.id)||geometry.has(s.record.id))continue;
    // The owner no longer maintains an imported approach's end: its terminal derivation goes with the extension.
    const {approachTerminal:_terminal,...derivations}=s.derivations!;
    put(s.record.id,{...s,derivations},'ownerExtensionsArchived');
  }
  entries.sort((a,b)=>a.sourceId.localeCompare(b.sourceId)||a.category.localeCompare(b.category)||a.id.localeCompare(b.id));
  const bySource:Record<string,Record<RetirementCategory,number>>={};
  for(const e of entries){const counts=bySource[e.sourceId]??={climbsHeld:0,approachesWithdrawn:0,segmentsWithdrawn:0,ownerExtensionsArchived:0,containersReleased:0,accessReleased:0};
    counts[e.category]++;}
  return {changed,entries,bySource,protectedHumanEdited:[...skippedHuman].sort()};
}

/** `retire-unverified-imports MUTATION_UUID [PREVIEW_SHA256]`. The preview reads one snapshot in a READ ONLY
 * transaction and proves no transaction id was assigned (it wrote nothing). Apply plans again under the write
 * lock, refuses a changed plan, and records the mutation once; repeating a mutation id replays its response. */
export async function retireUnverifiedImports(pool:Pool,mutationId:string,expectedSha256?:string){
  z.string().uuid().parse(mutationId);
  if(expectedSha256)z.string().regex(/^[a-f0-9]{64}$/u).parse(expectedSha256);
  const db=await pool.connect(),store=new ClimbingStore(pool);
  const actor={id:'service:rockexplorer:retire-unverified-imports',decisionId:'user:complete-climbs-only-20261118'};
  try{
    await db.query(expectedSha256?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL statement_timeout='60s'");
    if(expectedSha256)await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const old=(await db.query('SELECT response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,mutationId])).rows[0];
    if(old){if(expectedSha256&&old.response.planSha256!==expectedSha256)throw Error('Retirement identity already used for another plan');
      await db.query('COMMIT');return {...old.response,replayed:true};}
    const snapshot=await store.sourceSnapshot(db);
    const plan=planUnverifiedImportRetirement(snapshot.states,mutationId);
    const planSha256=canonicalHash({entries:plan.entries,protectedHumanEdited:plan.protectedHumanEdited,
      revisions:[...plan.changed].map(([id,s])=>[id,snapshot.states.get(id)!.record.revision,s.contributions,s.pendingCompletion??null])});
    const response={mutationId,planSha256,bySource:plan.bySource,entries:plan.entries,protectedHumanEdited:plan.protectedHumanEdited,
      applied:Boolean(expectedSha256),replayed:false};
    if(!expectedSha256){
      // Proof that the preview wrote nothing: a read-only transaction that never acquired a transaction id.
      const xid=(await db.query('SELECT txid_current_if_assigned()::text AS xid')).rows[0].xid;
      if(xid!==null)throw Error('Retirement preview acquired a transaction id');
      await db.query('ROLLBACK');return {...response,writes:{readOnly:true,transactionId:null}};
    }
    if(planSha256!==expectedSha256)throw Error('Retirement snapshot changed; preview again');
    await store.withdrawSource(db,actor,mutationId,snapshot.states,plan.changed);
    const request={operation:'RETIRE_UNVERIFIED_IMPORTS',planSha256};
    await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor.id,mutationId,canonicalHash(request),JSON.stringify(response),JSON.stringify(request)]);
    await db.query('COMMIT');return response;
  }catch(error){await db.query('ROLLBACK').catch(()=>undefined);throw error;}finally{db.release();}
}
