import {type ClimbingRecord,type RecordFields} from '../../../dist/climbing/model.js';
import {CoreConflict,type RecordState} from '../../../dist/climbing/record-state.js';

/** Complete organizational ancestry without asserting a location or creating
 * learning evidence. Imports may retain otherwise unplaceable historical work
 * in explicitly unlocated containers. New unlocated editor work needs a sector.
 * Original source and migration evidence is never rewritten. */
export function completePhysicalHierarchy(input:ReadonlyMap<string,RecordState>,
  identity:(kind:string,parts:readonly string[])=>string,retainHistoricalOrphans=false):Map<string,RecordState>{
  const states=new Map(input),changed=new Map<string,RecordState>();
  const put=(state:RecordState)=>{states.set(state.record.id,state);changed.set(state.record.id,state);};
  const parent=(id:string,parentId:string)=>{
    const state=states.get(id)!;if(state.record.parentId===parentId)return;
    const corrections={...state.corrections};delete corrections.parentId;
    put({...state,record:{...state.record,parentId},corrections,derivations:{...state.derivations,parentId}});
  };
  const container=(kind:'SECTOR'|'AREA'|'REGION',child:ClimbingRecord,parentId:string|null)=>{
    const id=identity(kind,['required-hierarchy',child.id]);
    const existing=states.get(id)?.record;
    if(existing){if(existing.kind!==kind||existing.parentId!==parentId||existing.visibility!==child.visibility)
      throw Error('Required hierarchy identity conflicts');return id;}
    // A label point or display polygon is not an observation of bouldering.
    const spatial={...child.spatial,precision:'UNKNOWN' as const,horizontalUncertaintyMetres:null,evidenceIds:[]};
    delete spatial.measurement;
    const fields:RecordFields={kind,parentId,name:(child.spatial.point||child.spatial.footprint?
      child.name+' · '+kind.toLowerCase():'Unlocated '+kind.toLowerCase()).slice(0,240),description:'',
      visibility:child.visibility,stage:child.stage==='ARCHIVED'?'ARCHIVED':'POTENTIAL_UNVISITED',generated:true,
      grouping:{membership:'AUTOMATIC',nameComponents:[]},spatial,sources:[],characteristics:[],media:[],establishment:[],
      grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null};
    const {visibility:_visibility,...derivations}=fields;
    put({record:{...fields,id,revision:1},createdByHuman:false,generatedByOwner:true,contributions:[],corrections:{},derivations});
    return id;
  };
  for(const state of input.values()){
    const record=state.record;if(record.kind!=='BOULDER'&&record.kind!=='LOW_CLIFF')continue;
    let sector=record.parentId?states.get(record.parentId)?.record:undefined;
    if(sector?.kind!=='SECTOR'){
      if(!retainHistoricalOrphans)throw new CoreConflict('DELIVERY_CONFLICT','Every boulder and low cliff needs a sector, area and region; select a sector for an unlocated place');
      let ancestor=sector;const seen=new Set([record.id]);
      while(ancestor&&!['AREA','REGION'].includes(ancestor.kind)){
        if(seen.has(ancestor.id))throw Error('Climbing hierarchy cycle');seen.add(ancestor.id);
        ancestor=ancestor.parentId?states.get(ancestor.parentId)?.record:undefined;
      }
      const id=container('SECTOR',record,ancestor?.id??null);parent(record.id,id);sector=states.get(id)!.record;
    }
  }
  // Empty and archived containers obey the same hierarchy as occupied ones.
  for(const {record:sector} of [...states.values()].filter(s=>s.record.kind==='SECTOR')){
    let area=sector.parentId?states.get(sector.parentId)?.record:undefined;
    if(sector.parentId&&!area)throw Error('Missing climbing relationship: '+sector.parentId);
    if(area?.kind!=='AREA'){
      if(area&&area.kind!=='REGION')throw new CoreConflict('DELIVERY_CONFLICT','A sector can only belong to an area');
      const id=container('AREA',sector,area?.id??null);parent(sector.id,id);area=states.get(id)!.record;
    }
  }
  for(const {record:area} of [...states.values()].filter(s=>s.record.kind==='AREA')){
    const region=area.parentId?states.get(area.parentId)?.record:undefined;
    if(area.parentId&&!region)throw Error('Missing climbing relationship: '+area.parentId);
    if(!region)parent(area.id,container('REGION',area,null));
    else if(region.kind!=='REGION')throw new CoreConflict('DELIVERY_CONFLICT','An area can only belong to a region');
  }
  return changed;
}
