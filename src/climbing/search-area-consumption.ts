import {mapAreaCoversPoint} from '../map/coverage.js';
import {canonicalValue,type RecordState} from './record-state.js';

/** Creation is positive area evidence, never identity matching to a direct opportunity.
 * Use the retained polygon (including holes), not a viewport or distance buffer. */
export function consumeSearchAreas(current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>,mutationId:string,consumedAt:string){
  const result=new Map<string,RecordState>();
  const created=[...changed.values()].map(s=>s.record).filter(r=>!current.has(r.id)&&
    (r.kind==='BOULDER'||r.kind==='CLIFF')&&r.stage!=='ARCHIVED'&&r.spatial.point).sort((a,b)=>a.id.localeCompare(b.id));
  if(!created.length)return result;
  for(const [id,state] of new Map([...current,...changed])){
    const area=state.record;
    if(area.kind!=='SEARCH_AREA'||area.stage!=='DEVELOPMENT_STARTED'||area.searchArea?.consumption||area.searchArea?.exploration?.completion||!area.spatial.footprint)continue;
    const target=area.searchArea?.target??'BOULDER';
    const matches=created.filter(r=>r.kind===target&&mapAreaCoversPoint(area.spatial.footprint!,r.spatial.point!.coordinates));
    const place=matches[0];if(!place)continue;
    const searchArea={...area.searchArea,target,consumption:{outcome:'SUCCEEDED' as const,placeId:place.id,placeKind:target,placeIds:matches.map(place=>place.id),placeRevision:place.revision,mutationId,consumedAt}};
    const next={...state,record:{...area,searchArea,revision:(current.get(id)?.record.revision??0)+1},
      corrections:{...state.corrections,searchArea}};
    if(canonicalValue(next)!==canonicalValue(state))result.set(id,next);
    for(const place of matches){
    const before=result.get(place.id)??changed.get(place.id)!;
    const discoveryOrigins=[...before.record.discoveryOrigins??[],{leadId:area.id,leadKind:'SEARCH_AREA' as const,scope:'AREA' as const,target,
      outcome:'SUCCEEDED' as const,consumedAt,sourceOwner:'ROCKEXPLORER' as const,title:area.name}];
    result.set(place.id,{...before,record:{...before.record,discoveryOrigins},corrections:{...before.corrections,discoveryOrigins}});
    }
  }
  return result;
}
