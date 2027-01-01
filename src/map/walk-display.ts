/** Only an explicit reviewed journey changes the legacy map style. The
 * absence of a connection never supplies a vertex, extension or route. */
export const TRACE_COLOR='#ad4317';

export function reviewedJourney(value:unknown):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&'reviewed' in value&&value.reviewed===true;
}

export function referenceTrace(j:unknown){
  if(!reviewedJourney(j))return;
  if(j.scope==='COMPLETE'&&(j.start==='PARKING'||j.start==='TRAILHEAD')&&j.end==='DESTINATION'&&
    j.status==='OPEN'&&j.navigation===true&&j.blocked===false)return;
  return {start:j.start==='GAP',end:j.end==='GAP'};
}

type Line={id:string;obsolete?:boolean|undefined;coordinates:[number,number][];properties?:Record<string,unknown>|undefined};
export function gapFeatures(line:Line):GeoJSON.Feature<GeoJSON.Point>[]{
  const gaps=referenceTrace(line.properties?.journey);
  if(line.obsolete||!gaps||line.coordinates.length<2)return [];
  // The owner's line is already in walking order, including reversed legs.
  return (['start','end'] as const).filter(end=>gaps[end]).map(end=>({
    type:'Feature',properties:{lineId:line.id,end},
    geometry:{type:'Point',coordinates:line.coordinates.at(end==='start'?0:-1)!}
  }));
}
