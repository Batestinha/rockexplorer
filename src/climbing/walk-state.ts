import type {ClimbingRecord} from './model.js';

type Walk=Pick<ClimbingRecord,'kind'|'spatial'>;
export const reviewedWalk=(r:Walk)=>r.kind==='APPROACH'&&r.spatial.evidenceIds.includes('rockingest:walk:v1');
export const reversedLeg=(r:Walk,id:string)=>reviewedWalk(r)&&r.spatial.evidenceIds.includes('reverse:'+id);
function tag(r:Walk,key:string){
  const found=r.spatial.evidenceIds.filter(v=>v.startsWith(key+':'));
  return found.length===1?found[0]!.slice(key.length+1):undefined;
}

// Keep the line as evidence. Only a separate, complete decision can supply
// instructions. A comparison or a terrain model never confirms an arrival.
export function walkingState(r:ClimbingRecord,records:ReadonlyMap<string,ClimbingRecord>){
  const reviewed=reviewedWalk(r),scope=tag(r,'scope')??'UNKNOWN',status=tag(r,'access')??'UNKNOWN';
  const start=tag(r,'start')??'UNKNOWN',end=tag(r,'end')??'UNKNOWN';
  let blocked=false,verified=reviewed&&scope==='COMPLETE'&&end==='DESTINATION'&&
    start===(r.parkingId?'PARKING':'TRAILHEAD')&&r.segmentIds.length>0;
  const seen=new Set<string>();
  const check=(id:string|null)=>{
    while(id&&!seen.has(id)){
      seen.add(id);
      const place=records.get(id);
      if(!place&&!reviewed)return;
      if(!place||place.stage==='ARCHIVED'||place.obsolete){blocked=true;return;}
      if(place.information?.accessRules?.some(rule=>rule.kind==='CLOSURE'||rule.id==='rockingest:withheld'))
        blocked=true;
      id=place.parentId;
    }
  };
  check(r.sectorId);
  for(const id of [r.id,...r.segmentIds,...(r.parkingId?[r.parkingId]:[]),...r.rockIds??[]]){
    check(id);
    const part=records.get(id);
    if(!part){verified=false;continue;}
    if(['BOULDER','CLIFF'].includes(part.kind))continue;
    const current=tag(part,'access');
    if(current==='WITHHELD'||current==='CLOSED')blocked=true;
    if(current!=='OPEN'||tag(part,'basis')!=='field-verified'||!part.spatial.evidenceIds.includes('rockingest:walk:v1'))verified=false;
    const sector=tag(part,'sector');
    if(sector)check(sector);
  }
  if(r.parkingId){
    const lot=records.get(r.parkingId),first=records.get(r.segmentIds[0]??'');
    const point=lot?.spatial.point?.coordinates,from=first?.line?.coordinates.at(reversedLeg(r,first.id)?-1:0);
    if(!point||!from||point[0]!==from[0]||point[1]!==from[1])verified=false;
  }
  return {scope,start,end,status,blocked,reviewed,navigation:!blocked&&(!reviewed||verified)};
}

// Read projection only. Keep the revision and the full immutable owner state.
export function walkView(record:ClimbingRecord):ClimbingRecord{
  if(!reviewedWalk(record))return record;
  const {approachMetrics,approachPreference,...rest}=record;
  return approachPreference?.basis&&approachPreference.basis!=='SOURCE_STATED'?rest:
    {...rest,...(approachPreference?{approachPreference}:{})};
}
