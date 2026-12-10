import {guideRockWithoutSector,type ClimbingRecord,type RecordFields} from './model.js';
import {CoreConflict,canonicalValue,type RecordState} from './record-state.js';
import {isClimb} from './roped-model.js';
import {pointReachesSector} from '../map/approach-clip.js';
import {approachMetres} from './approach-network.js';
import type {GroupingDistances} from './grouping.js';

/** Assembly and owner commands share this completion after spatial grouping.
 * Missing levels are explicit unlocated containers, never invented rocks or observations. */
export function completePhysicalHierarchy(input:ReadonlyMap<string,RecordState>,
  identity:(kind:string,parts:readonly string[])=>string,_retainHistoricalOrphans=false,
  distances:GroupingDistances={sectorMetres:100,areaMetres:2000,regionMetres:5000}):Map<string,RecordState>{
  const states=new Map(input),changed=new Map<string,RecordState>();
  // Child observations may establish proximity without inventing a container
  // centre or boundary. Keep these anchors transient, never as source facts.
  const anchors=new Map<string,[number,number][]>();
  for(const {record} of input.values())if(record.stage!=='ARCHIVED'&&record.spatial.point){
    let id:string|null=record.id;const seen=new Set<string>();
    while(id&&!seen.has(id)){seen.add(id);const a=anchors.get(id)??[];if(a.length<64)a.push(record.spatial.point.coordinates);anchors.set(id,a);id=input.get(id)?.record.parentId??null;}
  }
  const put=(state:RecordState)=>{states.set(state.record.id,state);changed.set(state.record.id,state);};
  const patch=(id:string,fields:Partial<RecordFields>)=>{
    const state=states.get(id)!;
    if(Object.entries(fields).every(([key,value])=>canonicalValue(state.record[key as keyof RecordFields])===canonicalValue(value)))return;
    const record={...state.record,...fields};if(record.parentId)delete record.parentOmission;
    // Completion refines a person's partial ancestor assignment. Persist that
    // refinement so an unrelated edit or vote cannot restore the missing level.
    const corrections={...state.corrections};
    for(const key of ['parentId','climb'] as const)if(Object.hasOwn(fields,key)&&Object.hasOwn(corrections,key))
      Object.assign(corrections,{[key]:fields[key]});
    if(record.parentId)delete corrections.parentOmission;
    put({...state,record,corrections,derivations:{...state.derivations,...fields},
      ...(state.contributions.length?{hierarchyBasis:canonicalValue(state.contributions.filter(c=>!c.withdrawn).sort((a,b)=>a.key.localeCompare(b.key)).map(c=>[c.key,c.revision]))}:{})});
  };
  const lookup=(id:string|null)=>{
    if(!id)return undefined;
    const record=states.get(id)?.record;
    if(!record)throw new CoreConflict('DELIVERY_CONFLICT','Missing climbing relationship: '+id);
    return record;
  };
  const container=(kind:'SECTOR'|'AREA'|'REGION',child:ClimbingRecord,parentId:string|null)=>{
    const below=(record:ClimbingRecord,ancestor:string)=>{const seen=new Set<string>();let r:ClimbingRecord|undefined=record;
      while(r&&!seen.has(r.id)){if(r.id===ancestor)return true;seen.add(r.id);r=r.parentId?states.get(r.parentId)?.record:undefined;}return false;};
    const points=anchors.get(child.id)??[];
    const candidates=[...states.values()].map(s=>s.record).filter(r=>r.kind===kind&&r.stage!=='ARCHIVED'&&r.id!==child.id&&
      !below(r,child.id)&&(!parentId||below(r,parentId)));
    if(points.length){
      const limit=kind==='SECTOR'?distances.sectorMetres:kind==='AREA'?distances.areaMetres:distances.regionMetres;
      const ranked=candidates.flatMap(r=>{const inside=r.spatial.footprint&&points.some(point=>pointReachesSector(r.spatial.footprint!,point));
        const targets=anchors.get(r.id)??[],distance=Math.min(Infinity,...points.flatMap(point=>targets.map(target=>approachMetres(point,target))));
        return inside||distance<=limit?[{r,distance:inside?0:distance}]:[];}).sort((a,b)=>a.distance-b.distance||a.r.id.localeCompare(b.r.id));
      if(ranked.length){const id=ranked[0]!.r.id;anchors.set(id,[...anchors.get(id)??[],...points].slice(0,64));return id;}
    }else if(parentId){
      const unlocated=candidates.filter(r=>r.parentId===parentId&&r.generated&&r.grouping?.membership==='AUTOMATIC'&&!r.spatial.point&&!r.spatial.footprint);
      if(unlocated.length===1)return unlocated[0]!.id;
    }
    const id=identity(kind,['required-hierarchy',child.id]),existing=states.get(id)?.record;
    if(existing){if(existing.kind!==kind||existing.parentId!==parentId)throw new CoreConflict('DELIVERY_CONFLICT','Automatic container identity conflicts');return id;}
    const fields:RecordFields={kind,parentId,name:`${child.name||'Unlocated'} · ${kind.toLowerCase()}`.slice(0,240),description:'',
      visibility:'PUBLIC',stage:child.stage==='ARCHIVED'?'ARCHIVED':'DEVELOPMENT_STARTED',generated:true,
      grouping:{membership:'AUTOMATIC',nameComponents:[]},
      spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
      sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null};
    const {visibility:_,...derivations}=fields;
    anchors.set(id,points);
    put({record:{...fields,sourceResolution:{unresolved:[]},id,revision:1},createdByHuman:false,generatedByOwner:true,contributions:[],corrections:{},derivations});return id;
  };
  const sectorFor=(child:ClimbingRecord,parent:ClimbingRecord|undefined):string=>{
    if(parent?.kind==='SECTOR')return parent.id;
    if(parent&&!['AREA','REGION'].includes(parent.kind))throw new CoreConflict('DELIVERY_CONFLICT','A physical rock or unassociated climb requires a sector');
    return container('SECTOR',child,parent?.id??null);
  };
  for(const {record} of input.values()){
    if(!['BOULDER','CLIFF'].includes(record.kind))continue;
    if(!record.parentId&&guideRockWithoutSector(record))continue;
    const parent=lookup(record.parentId);if(parent?.kind==='SECTOR')continue;
    patch(record.id,{parentId:sectorFor(record,parent)});
  }
  // Routes first, so separately described pitches inherit the route's context.
  const climbs=[...input.values()].filter(s=>isClimb(s.record.kind)&&s.record.stage!=='ARCHIVED').sort((a,b)=>Number(a.record.kind==='PITCH')-Number(b.record.kind==='PITCH'));
  const guideOnly=new Set<string>();
  for(const {record:original} of climbs){
    const record=states.get(original.id)!.record,parent=lookup(record.parentId),declared=record.climb;
    const route=record.kind==='PITCH'?lookup(declared?.routeId??(parent?.kind==='ROUTE'?parent.id:null)):undefined;
    if(record.kind==='PITCH'&&route?.kind!=='ROUTE')throw new CoreConflict('DELIVERY_CONFLICT','A separately described pitch requires its owning route');
    const rock=lookup(declared?.rockId??(parent&&['BOULDER','CLIFF'].includes(parent.kind)?parent.id:route?.climb?.rockId??null));
    if(rock&&!['BOULDER','CLIFF'].includes(rock.kind))throw new CoreConflict('DELIVERY_CONFLICT','A climb rock must be a physical rock');
    const supportedSector=lookup(rock?.parentId??declared?.sectorId??route?.climb?.sectorId??(parent&&['SECTOR','AREA','REGION'].includes(parent.kind)?parent.id:null));
    if(rock&&!supportedSector&&guideRockWithoutSector(rock)){
      guideOnly.add(record.id);
      continue;
    }
    if(!rock&&!parent&&!supportedSector&&declared&&!declared.ownership&&
       record.sources.some(source=>source.citations?.some(c=>['guide_entry','subject_relation','source_whereabouts'].includes(c.field)))){
      guideOnly.add(record.id);
      continue;
    }
    const sectorId=sectorFor(record,supportedSector);
    const climb={schemaVersion:1 as const,omissions:[],drawings:[],areaId:null,regionId:null,...declared,sectorId,
      ownership:rock?'ROCK' as const:'SECTOR' as const,rockId:rock?.id??null,routeId:route?.id??null};
    patch(record.id,{parentId:rock?.id??sectorId,climb});
  }
  for(const {record} of [...states.values()].filter(s=>s.record.kind==='SECTOR')){
    const parent=lookup(record.parentId);if(parent?.kind==='AREA')continue;
    if(parent&&parent.kind!=='REGION')throw new CoreConflict('DELIVERY_CONFLICT','A sector requires an area');
    patch(record.id,{parentId:container('AREA',record,parent?.id??null)});
  }
  for(const {record} of [...states.values()].filter(s=>s.record.kind==='AREA')){
    const parent=lookup(record.parentId);if(parent?.kind==='REGION')continue;
    if(parent)throw new CoreConflict('DELIVERY_CONFLICT','An area requires a region');
    patch(record.id,{parentId:container('REGION',record,null)});
  }
  for(const {record:original} of climbs){
    if(guideOnly.has(original.id))continue;
    const record=states.get(original.id)!.record,c=record.climb!,sector=lookup(c.sectorId)!,area=lookup(sector.parentId)!;
    patch(record.id,{climb:{...c,areaId:area.id,regionId:area.parentId,
      omissions:c.omissions.filter(o=>!['sector','area','region'].includes(o.element))}});
  }
  for(const [id,state] of changed)if(canonicalValue(state)===canonicalValue(input.get(id)))changed.delete(id);
  return changed;
}
