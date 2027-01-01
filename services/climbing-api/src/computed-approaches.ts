import {randomUUID} from 'node:crypto';
import {nearestOnOutline} from '../../../dist/climbing/approach-terminal.js';
import {approachLength} from '../../../dist/climbing/approach-network.js';
import {pointReachesSector} from '../../../dist/map/approach-clip.js';
import type {ClimbingRecord,RecordFields,TraceComparison} from '../../../dist/climbing/model.js';
import {canonicalValue,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';
import {emptySourceFields} from './source-record.js';
import {ApproachNetworkUnavailable,type ImportApproachNetwork} from './approach-network-client.js';
import {extensionFields,extensionIdentity,IMPORTED_ESTIMATED_CONNECTOR_METRES,OWNER_TERMINAL_EVIDENCE_SOURCE,type PublishedOutline} from './approach-terminals.js';

/** The owner's computed approach (approach derivations H, 2026-11-19). Praia da Adraga: the guide gives the parking and no
 * walk (the boulders are by the lot). A delivered sector that states no approach (approachNotStated, a verified NOT_STATED
 * verdict) with a placed parking and no other active approach gets one owner-made walk: Valhalla's path from the parking to
 * the nearest point of the sector's current border, or a dashed estimated connector over a definite NO_ROUTE up to
 * IMPORTED_ESTIMATED_CONNECTOR_METRES. It is labelled as computed, never as the guide's, and gets the same derivations.
 * A person's edit adopts it (kept, never regenerated); a source walk or a withdrawn verdict retires it. */
export const COMPUTED_APPROACH_NAME='Estimated walk (the guide states no approach)';
/** A Valhalla path longer than this is not a walk "by the lot": a finding instead of a computed approach. */
export const COMPUTED_APPROACH_MAX_METRES=3000;
export type ComputedApproachEntry={sectorId:string;approachId:string;parkingId:string|null;
  outcome:'CREATED'|'UPDATED'|'UNCHANGED'|'RETIRED'|'ADOPTED'|'DEFERRED'|'PARKING_INSIDE'|'NO_PARKING'|'OUTSIDE_COVERAGE'|'NO_ROUTE_BEYOND_BOUND'|'ROUTE_TOO_LONG'|'INVALID_PLAN';
  route?:'ROUTED'|'ESTIMATED_CONNECTOR';metres?:number;error?:string};
export type ComputedApproachPlan={changed:Map<string,RecordState>;created:Set<string>;entries:ComputedApproachEntry[];deferred:string[]};
type Router=Partial<Pick<ImportApproachNetwork,'evidence'>>;
type Point=[number,number];

export const computedApproachIdentity=(sectorId:string)=>extensionIdentity('computed-approach:'+sectorId);
export const computedWalkIdentity=(sectorId:string)=>extensionIdentity('computed-approach-walk:'+sectorId);
const active=(s:RecordState|undefined):s is RecordState=>Boolean(s&&s.record.stage!=='ARCHIVED');
const stillGenerated=(s:RecordState|undefined)=>Boolean(s&&s.generatedByOwner&&!s.createdByHuman&&!Object.keys(s.corrections).length);
const archived=(s:RecordState):RecordState=>{const next={...s,derivations:{...s.derivations,stage:'ARCHIVED'} as RecordFields};return {...next,record:resolveRecordState(next)};};

export async function planComputedApproaches(graph:ReadonlyMap<string,RecordState>,outlines:ReadonlyMap<string,PublishedOutline>,
  router:Router|undefined,only?:ReadonlySet<string>):Promise<ComputedApproachPlan>{
  const changed=new Map<string,RecordState>(),created=new Set<string>(),entries:ComputedApproachEntry[]=[],deferred:string[]=[];
  const states=[...graph.values()].sort((a,b)=>a.record.id.localeCompare(b.record.id));
  for(const sector of states){
    const s=sector.record;if(s.kind!=='SECTOR')continue;
    const approachId=computedApproachIdentity(s.id);if(only&&!only.has(s.id)&&!only.has(approachId))continue;
    const walkId=computedWalkIdentity(s.id),mine=graph.get(approachId),walk=graph.get(walkId);
    const others=states.filter(a=>active(a)&&a.record.kind==='APPROACH'&&a.record.sectorId===s.id&&a.record.id!==approachId);
    const retire=()=>{if(active(mine)&&stillGenerated(mine)){changed.set(approachId,archived(mine));if(active(walk)&&stillGenerated(walk))changed.set(walkId,archived(walk));
      entries.push({sectorId:s.id,approachId,parkingId:mine.record.parkingId,outcome:'RETIRED'});}};
    if(active(mine)&&!stillGenerated(mine)){entries.push({sectorId:s.id,approachId,parkingId:mine.record.parkingId,outcome:'ADOPTED'});continue;}
    const outline=outlines.get(s.id);
    if(s.spatial.evidenceIds.includes('rockingest:cartography:v1'))continue;
    if(!active(sector)||!s.approachNotStated||others.length||!outline){retire();continue;}
    // The sector's parking nearest its border; ties by id.
    const parkings=states.filter(p=>active(p)&&!p.regionalParking&&p.record.kind==='PARKING'&&p.record.sectorIds.includes(s.id)&&p.record.spatial.point)
      .map(p=>{const point=p.record.spatial.point!.coordinates as Point,border=nearestOnOutline(outline.footprint,point);
        return {id:p.record.id,point,border:border?.coordinate as Point|undefined,gap:border?.distance??Infinity};})
      .sort((a,b)=>a.gap-b.gap||a.id.localeCompare(b.id));
    const parking=parkings[0];
    if(!parking?.border){retire();entries.push({sectorId:s.id,approachId,parkingId:null,outcome:'NO_PARKING'});continue;}
    if(pointReachesSector(outline.footprint,parking.point)){retire();entries.push({sectorId:s.id,approachId,parkingId:parking.id,outcome:'PARKING_INSIDE'});continue;}
    const basis=mine?.record.computedApproach;
    if(active(mine)&&basis&&basis.parkingId===parking.id&&canonicalValue(basis.parkingPoint)===canonicalValue(parking.point)&&basis.outlineSha256===outline.sha256){
      entries.push({sectorId:s.id,approachId,parkingId:parking.id,outcome:'UNCHANGED',route:basis.route});continue;}
    // Without a configured network nothing is computed (and nothing retried): only an unavailable Valhalla defers the pass.
    if(!router?.evidence){entries.push({sectorId:s.id,approachId,parkingId:parking.id,outcome:'DEFERRED'});continue;}
    let evidence:Awaited<ReturnType<NonNullable<Router['evidence']>>>;
    try{evidence=await router.evidence(OWNER_TERMINAL_EVIDENCE_SOURCE,{requestId:randomUUID(),point:parking.point,route:{from:parking.point,to:parking.border}});}
    catch(error){if(error instanceof ApproachNetworkUnavailable){deferred.push(s.id);entries.push({sectorId:s.id,approachId,parkingId:parking.id,outcome:'DEFERRED'});continue;}throw error;}
    const route=evidence.route;let line:Point[],comparison:TraceComparison,estimated:boolean;
    if(evidence.coverage!=='INSIDE'||!route||route.status==='OUTSIDE_COVERAGE'){retire();entries.push({sectorId:s.id,approachId,parkingId:parking.id,outcome:'OUTSIDE_COVERAGE'});continue;}
    if(route.status==='ROUTED'){
      line=route.coordinates.map(p=>[p[0]!,p[1]!] as Point);estimated=false;
      if(approachLength(line)>COMPUTED_APPROACH_MAX_METRES){retire();entries.push({sectorId:s.id,approachId,parkingId:parking.id,outcome:'ROUTE_TOO_LONG',metres:Math.round(approachLength(line))});continue;}
      comparison={mode:'ROUTE',proofSha256:evidence.proofSha256,graphSha256:evidence.graphSha256??null,first:0,last:line.length-1,outcome:'ROUTED'};
    }else if(parking.gap<=IMPORTED_ESTIMATED_CONNECTOR_METRES){
      line=[parking.point,parking.border];estimated=true;
      comparison={mode:'ROUTE',proofSha256:evidence.proofSha256,graphSha256:evidence.graphSha256??null,first:0,last:1,outcome:'NO_ROUTE'};
    }else{retire();entries.push({sectorId:s.id,approachId,parkingId:parking.id,outcome:'NO_ROUTE_BEYOND_BOUND',metres:Math.round(parking.gap)});continue;}
    try{
      const approachFields={...emptySourceFields('APPROACH',COMPUTED_APPROACH_NAME),parentId:s.parentId,visibility:s.visibility,stage:s.stage,generated:true,
        sectorId:s.id,parkingId:parking.id,segmentIds:[walkId],
        computedApproach:{method:'COMPUTED_FROM_PARKING_V1',parkingId:parking.id,parkingPoint:parking.point,outlineSha256:outline.sha256,route:estimated?'ESTIMATED_CONNECTOR':'ROUTED'}} as RecordFields;
      const walkFields={...extensionFields({...s,parentId:s.parentId} as ClimbingRecord,s.name,line,walkId,outline.sha256,undefined,undefined,{comparison,estimated}),
        name:`${s.name}: ${COMPUTED_APPROACH_NAME}`.slice(0,240),parentId:s.parentId,visibility:s.visibility,stage:s.stage} as RecordFields;
      const write=(id:string,fields:RecordFields,existing:RecordState|undefined)=>{
        const {visibility:_v,...derivations}=fields;
        if(!existing){changed.set(id,{record:{...fields,id,revision:1} as ClimbingRecord,createdByHuman:false,generatedByOwner:true,contributions:[],corrections:{},derivations});created.add(id);return;}
        if(canonicalValue(existing.derivations)===canonicalValue(derivations))return;
        const next:RecordState={...existing,derivations};changed.set(id,{...next,record:resolveRecordState(next)});
      };
      write(walkId,walkFields,walk);write(approachId,approachFields,mine);
      entries.push({sectorId:s.id,approachId,parkingId:parking.id,outcome:mine?'UPDATED':'CREATED',route:estimated?'ESTIMATED_CONNECTOR':'ROUTED',metres:Math.round(approachLength(line))});
    }catch(error){changed.delete(walkId);changed.delete(approachId);created.delete(walkId);created.delete(approachId);
      entries.push({sectorId:s.id,approachId,parkingId:parking.id,outcome:'INVALID_PLAN',error:(error instanceof Error?error.message:String(error)).slice(0,300)});}
  }
  return {changed,created,entries,deferred};
}
