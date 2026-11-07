import {ClimbingRecordSchema,accessParentId,type ClimbingRecord,type RecordFields} from '../../../dist/climbing/model.js';
import {canonicalValue,replaceRecordReferences,type RecordState} from '../../../dist/climbing/record-state.js';
import {planGroups,visibilityRank,GroupingDistancesSchema,type GroupingDistances,type GroupKind,type GroupEdge} from '../../../dist/climbing/grouping.js';
import {completePhysicalHierarchy} from './physical-hierarchy.js';

type Spatial=ClimbingRecord['spatial'];
export interface GroupingGeometry{
  edges(records:readonly ClimbingRecord[],metres:number):Promise<GroupEdge[]>;
  envelopes(groups:readonly {id:string;members:readonly ClimbingRecord[]}[],kind:GroupKind):Promise<Map<string,Pick<Spatial,'point'|'footprint'>>>;
}
export type GroupingIdentity=(kind:string,parts:readonly string[])=>string;
const groupKinds=['SECTOR','AREA','REGION'] as const;
const physical=(record:ClimbingRecord)=>record.kind==='BOULDER'||record.kind==='LOW_CLIFF';
const active=(record:ClimbingRecord)=>!['BUSTED','ARCHIVED'].includes(record.stage);
/** Routine publication must not reinterpret the membership of unrelated work. */
export function geographicChanges(before:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>):Set<string>{
  const signature=(r:ClimbingRecord|undefined)=>r&&[r.kind,r.parentId,r.visibility,active(r),r.spatial.point,r.spatial.footprint];
  return new Set([...changed].filter(([id,state])=>canonicalValue(signature(before.get(id)?.record))!==canonicalValue(signature(state.record))).map(([id])=>id));
}
export function groupingChanges(before:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>){
  const result={SECTOR:{created:0,retired:0,movedMembers:0},AREA:{created:0,retired:0,movedMembers:0},REGION:{created:0,retired:0,movedMembers:0}};
  for(const [id,state] of changed){const r=state.record,prior=before.get(id)?.record;
    if(groupKinds.includes(r.kind as GroupKind)){
      const count=result[r.kind as GroupKind];if(!prior)count.created++;
      if(prior&&prior.stage!=='ARCHIVED'&&r.stage==='ARCHIVED')count.retired++;
    }
    const level=physical(r)?'SECTOR':r.kind==='SECTOR'?'AREA':r.kind==='AREA'?'REGION':null;
    if(level&&r.parentId!==(prior?.parentId??null))result[level].movedMembers++;
  }
  return result;
}

/** Runs inside the owner's write transaction. Geometric grouping never creates
 * an observation, changes a physical position, or infers a development stage.
 * Source containers and authored membership remain fixed. */
export async function reconcileAutomaticGrouping(input:ReadonlyMap<string,RecordState>,rawDistances:GroupingDistances,
  geometry:GroupingGeometry,identity:GroupingIdentity,redirects=new Map<string,string>(),scope?:ReadonlySet<string>,
  previous:ReadonlyMap<string,RecordState>=input):Promise<Map<string,RecordState>>{
  if(input.size>50_000)throw Error('Grouping exceeds its record bound');
  const distances=GroupingDistancesSchema.parse(rawDistances),states=new Map(input),mutable=scope?new Set(scope):undefined;
  const reshape=new Set<string>(),touchedAccess=new Set<string>();
  for(const id of scope??[])for(const graph of [previous,input]){
    let next:string|null=id;const seen=new Set<string>();
    while(next&&!seen.has(next)){seen.add(next);reshape.add(next);next=graph.get(next)?.record.parentId??null;}
  }
  // A sector split derives complete approaches from one retained approach.
  // Later source/author changes still reach those copies; a copy's own human
  // corrections remain independent. Archived copies keep their history.
  for(const [id,state] of states)if(state.derivedAccessId&&active(state.record)){
    const origin=states.get(state.derivedAccessId);if(!origin||origin.record.kind!=='APPROACH')throw Error('Derived approach origin is unavailable');
    const {id:_id,revision:_revision,...inherited}=origin.record;
    const fields={...inherited,parentId:state.record.parentId,sectorId:state.record.sectorId};
    states.set(id,{...state,contributions:origin.contributions,derivations:fields,
      record:ClimbingRecordSchema.parse({...fields,...state.corrections,id,revision:state.record.revision})});
  }
  const replace=(id:string,patch:Partial<RecordFields>)=>{
    const before=states.get(id)!;
    if(Object.entries(patch).every(([key,value])=>canonicalValue(before.record[key as keyof RecordFields])===canonicalValue(value)))return;
    const corrections={...before.corrections};for(const key of Object.keys(patch) as (keyof RecordFields)[])delete corrections[key];
    states.set(id,{...before,record:{...before.record,...patch},corrections,derivations:{...before.derivations,...patch}});
  };
  const available=(record:ClimbingRecord)=>{
    const seen=new Set<string>();let parent=record.parentId;
    while(parent){if(seen.has(parent))throw Error('Grouping hierarchy cycle');seen.add(parent);
      const ancestor=states.get(parent)?.record;if(!ancestor||!active(ancestor))return false;parent=ancestor.parentId;}
    return active(record);
  };
  for(const kind of groupKinds){
    const childKind=kind==='SECTOR'?'BOULDER':kind==='AREA'?'SECTOR':'AREA';
    const candidates=[...states.values()].map(s=>s.record).filter(r=>available(r)&&
      (childKind==='BOULDER'?physical(r):r.kind===childKind)&&(childKind==='BOULDER'?r.spatial.point&&r.spatial.precision!=='SKETCH':r.spatial.footprint||r.spatial.point));
    const candidateIds=new Set(candidates.map(r=>r.id));
    const containers=[...states.values()].map(s=>s.record).filter(r=>r.kind===kind&&available(r));
    const containerIds=new Set(containers.map(r=>r.id));
    // Keep independently authored work and unlocated members when their last
    // located neighbour moves. Such a container cannot be silently retired.
    const held=new Set([...states.values()].filter(s=>active(s.record)&&s.record.parentId&&!candidateIds.has(s.record.id)&&
      !['PARKING','APPROACH'].includes(s.record.kind)).map(s=>s.record.parentId!));
    const automatic=new Set(containers.filter(r=>r.generated&&!r.sources.length&&r.grouping?.membership!=='EXPLICIT'&&
      !r.establishment.length&&!r.media.length&&!held.has(r.id)).map(r=>r.id));
    const members=candidates.filter(record=>!record.parentId||containerIds.has(record.parentId)).map(record=>({
      id:record.id,parentId:record.parentId,visibility:record.visibility,
      pinned:Boolean(record.parentId&&(!automatic.has(record.parentId)||record.grouping?.membership==='EXPLICIT'||
        mutable&&!mutable.has(record.id)||
        visibilityRank[states.get(record.parentId)!.record.visibility]<visibilityRank[record.visibility]||
        !record.generated&&!physical(record)&&record.sources.length)),
    }));
    const eligible=new Set(members.map(m=>m.id)),records=candidates.filter(r=>eligible.has(r.id));
    const metres=kind==='SECTOR'?distances.sectorMetres:kind==='AREA'?distances.areaMetres:distances.regionMetres;
    const plan=planGroups(kind,members,containers.map(r=>({id:r.id,name:r.name,visibility:r.visibility,automatic:automatic.has(r.id),
      nameComponents:r.grouping?.nameComponents[0]===r.name?r.grouping.nameComponents:[]})),members.some(m=>!m.pinned)?await geometry.edges(records,metres):[],identity);
    const successors=new Map<string,Set<string>>();
    for(const group of plan.groups)for(const member of group.members){const old=states.get(member)!.record.parentId;
      if(old){const next=successors.get(old)??new Set<string>();next.add(group.id);successors.set(old,next);}}
    for(const group of plan.groups)if(group.created){
      if(states.has(group.id))throw Error('Generated grouping identity already has retained history');
      const member=states.get(group.members[0]!)!.record;
      const record:ClimbingRecord={id:group.id,revision:1,kind,name:group.names[0]??`${kind[0]}${kind.slice(1).toLowerCase()} ${group.id.slice(0,8)}`,
        description:'',parentId:null,visibility:member.visibility,stage:'POTENTIAL_UNVISITED',generated:true,
        grouping:{membership:'AUTOMATIC',nameComponents:group.names},
        spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
        sources:[],characteristics:[],establishment:[],media:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null};
      const {id:_id,revision:_revision,...fields}=record;
      states.set(record.id,{record,createdByHuman:false,generatedByOwner:true,contributions:[],corrections:{},derivations:fields});
      automatic.add(record.id);
      mutable?.add(record.id);
    }
    for(const move of plan.moved){replace(move.id,{parentId:move.to});reshape.add(move.to);if(move.from)reshape.add(move.from);}
    const shaped=plan.groups.filter(group=>automatic.has(group.id)&&(!mutable||group.created||reshape.has(group.id)||group.members.some(id=>mutable.has(id))));
    const shapeInputs=shaped.map(group=>({id:group.id,members:group.members.map(id=>states.get(id)!.record)
      .filter(member=>visibilityRank[member.visibility]<=visibilityRank[states.get(group.id)!.record.visibility])}));
    const envelopes=await geometry.envelopes(shapeInputs.filter(group=>group.members.length),kind);
    for(const group of shaped){
      const record=states.get(group.id)!.record,envelope=envelopes.get(group.id);
      // A private child can belong to a public/member place, but its coordinates
      // cannot become that parent's persisted public geometry.
      replace(group.id,{spatial:{...(envelope??{point:null,footprint:null}),precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
        ...(group.names.length?{name:group.names[0]!}:{}),grouping:{membership:'AUTOMATIC',nameComponents:group.names}});
      if(canonicalValue(record.spatial)!==canonicalValue(states.get(group.id)!.record.spatial))mutable?.add(group.id);
    }
    if(kind==='SECTOR')for(const id of transferAccess(states,successors,replace,identity,redirects))touchedAccess.add(id);
    const occupied=new Set([...states.values()].filter(s=>active(s.record)&&s.record.parentId).map(s=>s.record.parentId!));
    for(const retired of plan.retired){
      if(!occupied.has(retired.id)){
        replace(retired.id,{stage:'ARCHIVED'});
        // A split cannot choose one successor on behalf of a saved link. A
        // complete merge has a single successor and preserves all old aliases.
        if(retired.successors.length===1)redirects.set(retired.id,retired.successors[0]!);
      }
    }
  }
  for(const [from,to] of redirects)for(const [id,state] of states)states.set(id,replaceRecordReferences(state,from,to));
  for(const [id,state] of completePhysicalHierarchy(states,identity))states.set(id,state);
  // An approach lives beside the sector it serves. Once the hierarchy is complete,
  // a regrouped approach whose parent is not an ancestor of its sector moves
  // under that sector's area or region; a parent already above it is kept.
  const ancestors=(id:string)=>{const result=new Set<string>();let parent=states.get(id)?.record.parentId;
    while(parent&&!result.has(parent)){result.add(parent);parent=states.get(parent)?.record.parentId;}return result;};
  for(const id of touchedAccess){const state=states.get(id);
    if(!state||!active(state.record)||state.record.kind!=='APPROACH'||!state.record.sectorId)continue;
    if(!state.record.parentId||!ancestors(state.record.sectorId).has(state.record.parentId))
      replace(id,{parentId:accessParentId(state.record.sectorId,ref=>states.get(ref)?.record)});
  }
  const changed=new Map<string,RecordState>();
  for(const [id,state] of states)if(canonicalValue(state)!==canonicalValue(input.get(id))){
    ClimbingRecordSchema.parse(state.record);changed.set(id,state);
  }
  return changed;
}

/** Splitting a sector makes one complete approach per new owning sector while
 * retaining the same shared segments. A merge preserves each named approach.
 * Crossing an audience boundary never publishes previously protected access. */
function transferAccess(states:Map<string,RecordState>,mapping:ReadonlyMap<string,ReadonlySet<string>>,
  replace:(id:string,patch:Partial<RecordFields>)=>void,identity:GroupingIdentity,redirects:Map<string,string>):Set<string>{
  const contents=({id:_id,revision:_revision,parentId:_parent,sectorId:_sector,...fields}:ClimbingRecord)=>canonicalValue(fields);
  // An approach lives beside the sector it serves; its final parent is settled
  // by the caller once the container hierarchy is complete.
  const beside=(sector:string)=>accessParentId(sector,id=>states.get(id)?.record),touched=new Set<string>();
  const targets=(sector:string)=>{
    const before=states.get(sector)!.record;
    return [...mapping.get(sector)??[sector]].filter(id=>states.get(id)?.record.visibility===before.visibility).sort();
  };
  for(const state of [...states.values()]){
    const record=state.record;if(!active(record))continue;
    if(record.kind==='PARKING'){
      const sectorIds=[...new Set(record.sectorIds.flatMap(id=>mapping.has(id)?targets(id):[id]))].sort();
      // An empty retired sector retains its historical parking relationship.
      if(sectorIds.length)replace(record.id,{sectorIds});
    }
    if(record.kind!=='APPROACH'||!record.sectorId||!mapping.has(record.sectorId))continue;
    const next=targets(record.sectorId);if(!next.length)continue;
    const primary=next.includes(record.sectorId)?record.sectorId:next[0]!;
    replace(record.id,{sectorId:primary});touched.add(record.id);
    for(const sector of next)if(sector!==primary){
      const origin=state.derivedAccessId??record.id;
      if([...states.values()].some(s=>active(s.record)&&s.record.kind==='APPROACH'&&s.record.sectorId===sector&&
        (s.derivedAccessId??s.record.id)===origin&&contents(s.record)===contents(record)))continue;
      const id=identity('APPROACH',[record.id,sector]);touched.add(id);
      const existing=states.get(id);
      if(existing){
        if(existing.record.kind!=='APPROACH'||existing.record.sectorId!==sector||
          canonicalValue(existing.record.segmentIds)!==canonicalValue(record.segmentIds))throw Error('Regrouped approach identity conflicts');
        continue;
      }
      const {id:_id,revision:_revision,...fields}=record;
      const corrections=state.derivedAccessId?{...state.corrections}:{};delete corrections.parentId;delete corrections.sectorId;
      states.set(id,{record:{...record,id,revision:1,parentId:beside(sector),sectorId:sector},createdByHuman:false,generatedByOwner:true,
        derivedAccessId:origin,contributions:state.contributions,corrections,derivations:{...fields,parentId:beside(sector),sectorId:sector}});
    }
  }
  const families=new Map<string,RecordState[]>();
  // Copies of one approach for one sector are the same approach; their parents
  // beside that sector are settled later and do not tell them apart.
  for(const state of states.values())if(active(state.record)&&state.record.kind==='APPROACH'){
    const {id:_id,revision:_revision,parentId:_parent,...fields}=state.record;
    const key=canonicalValue([state.derivedAccessId??state.record.id,fields]),members=families.get(key)??[];
    members.push(state);families.set(key,members);
  }
  for(const family of families.values())if(family.length>1){
    family.sort((a,b)=>Number(Boolean(a.derivedAccessId))-Number(Boolean(b.derivedAccessId))||a.record.id.localeCompare(b.record.id));
    for(const redundant of family.slice(1))if(redundant.derivedAccessId){
      replace(redundant.record.id,{stage:'ARCHIVED'});redirects.set(redundant.record.id,family[0]!.record.id);
    }
  }
  return touched;
}
