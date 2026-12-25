import polygonClipping from 'polygon-clipping';
import {mapAreaCoversPoint} from '../map/coverage.js';
import type {ClimbingRecord} from './model.js';
import {SEARCH_AREA_LIMITS,type SearchAreaExploration,type SearchedGeometry,type SearchedPatch} from './place-domain.js';
import {CoreConflict,canonicalValue,type RecordState} from './record-state.js';

type Area=NonNullable<ClimbingRecord['spatial']['footprint']>;
type Rings=[number,number][][];
const EARTH_RADIUS_METRES=6_371_008.8;
const polygons=(area:Area|SearchedGeometry):Rings[]=>(area.type==='Polygon'?[area.coordinates]:area.coordinates) as Rings[];
/** Area of a ring on the sphere, in square metres; the sign follows the winding. */
function ringSquareMetres(ring:[number,number][]){
  let sum=0;
  for(let i=0;i<ring.length-1;i++){
    const [lon1,lat1]=ring[i]!,[lon2,lat2]=ring[i+1]!;
    sum+=(lon2-lon1)*Math.PI/180*(2+Math.sin(lat1*Math.PI/180)+Math.sin(lat2*Math.PI/180));
  }
  return sum*EARTH_RADIUS_METRES*EARTH_RADIUS_METRES/2;
}
/** Square metres of a set of polygons whose first ring is the outline and whose other rings are holes. */
export function areaSquareMetres(shapes:readonly Rings[]){
  return shapes.reduce((total,rings)=>total+Math.max(0,Math.abs(ringSquareMetres(rings[0]??[]))-
    rings.slice(1).reduce((holes,ring)=>holes+Math.abs(ringSquareMetres(ring)),0)),0);
}
const vertices=(geometry:SearchedGeometry)=>polygons(geometry).reduce((n,rings)=>n+rings.reduce((m,ring)=>m+ring.length,0),0);

export const emptyExploration=():SearchAreaExploration=>({revision:1,discoveries:[],searched:[]});
/** An area still being explored: not busted, not archived, not completed, and not closed by a first find that
 * nobody has reopened yet. */
export function searchAreaOpen(record:ClimbingRecord){
  return record.kind==='SEARCH_AREA'&&record.stage==='DEVELOPMENT_STARTED'&&!record.searchArea?.consumption&&!record.searchArea?.exploration?.completion;
}
export type SearchedCoverage={
  /** The area inside the retained boundary, holes left out. Null when the area has no boundary. */
  areaSquareMetres:number|null;
  /** Null when nobody recorded searched ground, or when it cannot be measured. Never inferred from finds. */
  searchedSquareMetres:number|null;
  share:number|null;
  patches:number;
};
/** Human searched coverage: the union of the recorded patches, clipped to the boundary as it stands now. Overlapping
 * patches count once and ground inside a hole of the boundary never counts. A find says nothing here. */
export function searchedCoverage(footprint:Area|null|undefined,patches:readonly SearchedPatch[]):SearchedCoverage{
  const total=footprint?areaSquareMetres(polygons(footprint)):null;
  if(!footprint||!total||!patches.length)return {areaSquareMetres:total,searchedSquareMetres:null,share:null,patches:patches.length};
  if(patches.some(patch=>patch.whole))return {areaSquareMetres:total,searchedSquareMetres:total,share:1,patches:patches.length};
  try{
    const drawn=patches.flatMap(patch=>patch.geometry?polygons(patch.geometry):[]);
    const [first,...rest]=drawn;
    const searched=polygonClipping.intersection(polygons(footprint) as never,polygonClipping.union(first as never,...rest as never[])) as unknown as Rings[];
    const metres=Math.min(total,areaSquareMetres(searched));
    return {areaSquareMetres:total,searchedSquareMetres:metres,share:Math.min(1,metres/total),patches:patches.length};
  }catch{
    // A shape the clipper cannot order is not a reason to invent a figure.
    return {areaSquareMetres:total,searchedSquareMetres:null,share:null,patches:patches.length};
  }
}
/** What a list or a panel says about an area, each measure on its own. */
export function explorationSummary(record:Pick<ClimbingRecord,'kind'|'stage'|'searchArea'|'spatial'>){
  const exploration=record.searchArea?.exploration,consumption=record.searchArea?.consumption;
  const state=record.stage==='BUSTED'||consumption?.outcome==='BUSTED'?'BUSTED' as const:record.stage==='ARCHIVED'?'ARCHIVED' as const:
    exploration?.completion?'COMPLETED' as const:consumption?.outcome==='SUCCEEDED'?'CLOSED_BY_FIRST_FIND' as const:'OPEN' as const;
  const legacy=consumption?.outcome==='SUCCEEDED'?consumption.placeIds??[consumption.placeId]:[];
  const places=[...new Set([...(exploration?.discoveries.map(found=>found.placeId)??[]),...legacy])];
  return {state,revision:exploration?.revision??1,discoveries:places.length,placeIds:places,
    searched:searchedCoverage(record.spatial.footprint,exploration?.searched??[]),reopened:exploration?.reopened?.length??0};
}

function withSearchArea(state:RecordState,searchArea:NonNullable<ClimbingRecord['searchArea']>,revision:number):RecordState{
  return {...state,record:{...state.record,searchArea,revision},corrections:{...state.corrections,searchArea}};
}
/** Progressive exploration: a boulder or cliff created or imported inside an open search area is recorded as a
 * discovery of that area and the area stays open. The place keeps the same lineage a first find gave it. Uses the
 * retained polygon with its holes, never a viewport or a distance. */
export function recordSearchAreaDiscoveries(current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>,mutationId:string,discoveredAt:string){
  const result=new Map<string,RecordState>();
  const created=[...changed.values()].map(s=>s.record).filter(r=>!current.has(r.id)&&
    (r.kind==='BOULDER'||r.kind==='CLIFF')&&r.stage!=='ARCHIVED'&&r.spatial.point).sort((a,b)=>a.id.localeCompare(b.id));
  if(!created.length)return result;
  for(const [id,state] of new Map([...current,...changed])){
    const area=state.record;
    if(!searchAreaOpen(area)||!area.spatial.footprint)continue;
    const target=area.searchArea?.target??'BOULDER',exploration=area.searchArea?.exploration??emptyExploration();
    const known=new Set(exploration.discoveries.map(found=>found.placeId));
    const matches=created.filter(r=>r.kind===target&&!known.has(r.id)&&mapAreaCoversPoint(area.spatial.footprint!,r.spatial.point!.coordinates));
    if(!matches.length)continue;
    if(exploration.discoveries.length+matches.length>SEARCH_AREA_LIMITS.discoveries)throw new CoreConflict('DELIVERY_CONFLICT','This search area holds too many discoveries; complete it and start another');
    const searchArea={...area.searchArea,target,exploration:{...exploration,discoveries:[...exploration.discoveries,
      ...matches.map(place=>({placeId:place.id,placeKind:target,placeRevision:place.revision,mutationId,discoveredAt}))]}};
    const next=withSearchArea(state,searchArea,(current.get(id)?.record.revision??0)+1);
    if(canonicalValue(next)!==canonicalValue(state))result.set(id,next);
    for(const place of matches){
      const before=result.get(place.id)??changed.get(place.id)!;
      const discoveryOrigins=[...before.record.discoveryOrigins??[],{leadId:area.id,leadKind:'SEARCH_AREA' as const,scope:'AREA' as const,target,
        outcome:'SUCCEEDED' as const,consumedAt:discoveredAt,sourceOwner:'ROCKEXPLORER' as const,title:area.name}];
      result.set(place.id,{...before,record:{...before.record,discoveryOrigins},corrections:{...before.corrections,discoveryOrigins}});
    }
  }
  return result;
}

export type ExplorationAction=
  {type:'SEARCHED';patchId:string;geometry:SearchedGeometry;searchedAt:string|null}|
  {type:'SEARCHED_WHOLE';patchId:string;searchedAt:string|null}|
  {type:'WITHDRAW_SEARCHED';patchId:string}|{type:'COMPLETE'}|{type:'REOPEN'};
/** Explicit exploration steps on one search area. The caller has checked identity and revision. */
export function applyExploration(state:RecordState,action:ExplorationAction,context:{mutationId:string;actorId:string;recordedAt:number}):RecordState{
  const record=state.record,now=new Date(context.recordedAt).toISOString();
  if(record.kind!=='SEARCH_AREA')throw new CoreConflict('DELIVERY_CONFLICT','Searched ground and completion belong to a search area');
  if(record.stage==='ARCHIVED')throw new CoreConflict('DELIVERY_CONFLICT','This search area is archived');
  const details=record.searchArea??{target:'BOULDER' as const},exploration=details.exploration??emptyExploration();
  const save=(next:SearchAreaExploration,rest:Omit<typeof details,'exploration'>=details)=>withSearchArea(state,{...rest,exploration:next},record.revision+1);
  if(action.type==='REOPEN'){
    if(record.stage==='BUSTED'||details.consumption?.outcome==='BUSTED')throw new CoreConflict('DELIVERY_CONFLICT','A busted search area stays busted');
    const {consumption,...open}=details;
    if(consumption?.outcome==='SUCCEEDED')return reopenFirstFind(state,context.mutationId,now,'EXPLICIT')!;
    if(!exploration.completion)throw new CoreConflict('DELIVERY_CONFLICT','This search area is already open');
    const {completion,...rest}=exploration;
    return save({...rest,revision:exploration.revision+1,reopened:[...exploration.reopened??[],{basis:'EXPLICIT',mutationId:context.mutationId,reopenedAt:now,completion}]},open);
  }
  if(!searchAreaOpen(record))throw new CoreConflict('DELIVERY_CONFLICT','This search area is closed; reopen it first');
  if(action.type==='COMPLETE')return save({...exploration,completion:{mutationId:context.mutationId,actorId:context.actorId,completedAt:now}});
  if(action.type==='WITHDRAW_SEARCHED'){
    if(!exploration.searched.some(patch=>patch.id===action.patchId))throw new CoreConflict('DELIVERY_CONFLICT','That searched ground is no longer recorded');
    return save({...exploration,searched:exploration.searched.filter(patch=>patch.id!==action.patchId)});
  }
  if(!record.spatial.footprint)throw new CoreConflict('DELIVERY_CONFLICT','Draw the boundary of this search area first');
  if(exploration.searched.some(patch=>patch.id===action.patchId))throw new CoreConflict('DELIVERY_CONFLICT','That searched ground is already recorded');
  if(action.searchedAt&&Date.parse(action.searchedAt)>context.recordedAt+30_000)throw new CoreConflict('DELIVERY_CONFLICT','The search time is in the future');
  const base={id:action.patchId,actorId:context.actorId,searchedAt:action.searchedAt??now,recordedAt:now,mutationId:context.mutationId,revision:record.revision};
  if(action.type==='SEARCHED_WHOLE')return save({...exploration,searched:[...exploration.searched,{...base,whole:true,geometry:null}]});
  const patch:SearchedPatch={...base,whole:false,geometry:action.geometry};
  if(exploration.searched.length>=SEARCH_AREA_LIMITS.patches||
      exploration.searched.reduce((n,p)=>n+(p.geometry?vertices(p.geometry):0),vertices(action.geometry))>SEARCH_AREA_LIMITS.vertices)
    throw new CoreConflict('DELIVERY_CONFLICT','This search area holds too many searched patches; mark the whole area searched or complete it');
  // Ground outside the boundary is not part of this area: a patch that touches none of it records nothing.
  const inside=searchedCoverage(record.spatial.footprint,[patch]);
  if(inside.searchedSquareMetres===null)throw new CoreConflict('DELIVERY_CONFLICT','The drawn shape cannot be measured; draw it again without crossing lines');
  if(inside.searchedSquareMetres<=0)throw new CoreConflict('DELIVERY_CONFLICT','The drawn ground lies outside this search area');
  return save({...exploration,searched:[...exploration.searched,patch]});
}
/** Historical migration: an area that a first find closed becomes open again. The closure is kept word for word,
 * its places become the first discoveries, and searched ground stays unknown. Busted, archived and completed areas
 * are left alone; an area that was already reopened returns null, so running this again changes nothing. */
export function reopenFirstFind(state:RecordState,mutationId:string,reopenedAt:string,basis:'FIRST_FIND_MIGRATION'|'EXPLICIT'='FIRST_FIND_MIGRATION'):RecordState|null{
  const record=state.record,details=record.searchArea,consumption=details?.consumption;
  if(record.kind!=='SEARCH_AREA'||record.stage!=='DEVELOPMENT_STARTED'||!details||consumption?.outcome!=='SUCCEEDED')return null;
  const {consumption:_closed,...rest}=details,exploration=details.exploration??emptyExploration();
  const known=new Set(exploration.discoveries.map(found=>found.placeId));
  const discoveries=[...exploration.discoveries,...(consumption.placeIds??[consumption.placeId]).filter(id=>!known.has(id)).map(placeId=>({placeId,
    placeKind:consumption.placeKind,placeRevision:placeId===consumption.placeId?consumption.placeRevision:0,mutationId:consumption.mutationId,discoveredAt:consumption.consumedAt}))];
  return withSearchArea(state,{...rest,exploration:{...exploration,revision:exploration.revision+1,discoveries,
    reopened:[...exploration.reopened??[],{basis,mutationId,reopenedAt,consumption}]}},record.revision+1);
}
