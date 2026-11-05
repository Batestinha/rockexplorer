import type {ClimbingRecord} from './model.js';
import {approachSectorArrival,clipLineAtArrival} from '../map/approach-clip.js';

/** Resolve only the authorized graph. Authored sections stay unchanged; the
 * displayed complete approach ends on its single owning sector's boundary. */
export function approachGeometry(record:ClimbingRecord,records:ReadonlyMap<string,ClimbingRecord>){
  if(record.kind!=='APPROACH'||!record.sectorId||record.parentId!==record.sectorId)return null;
  const owner=records.get(record.sectorId);
  if(!owner||owner.kind!=='SECTOR'||owner.stage==='ARCHIVED')return null;
  const coordinates:[number,number][]=[];
  for(const id of record.segmentIds){
    const segment=records.get(id);
    if(!segment||segment.kind!=='PATH_SEGMENT'||segment.stage==='ARCHIVED'||!segment.line)return null;
    const points=segment.line.coordinates;
    if(coordinates.length){const end=coordinates.at(-1)!;
      if(end[0]!==points[0]![0]||end[1]!==points[0]![1])return null;}
    coordinates.push(...(coordinates.length?points.slice(1):points));
  }
  if(coordinates.length<2)return null;
  const polygon=owner.spatial.footprint,arrival=polygon&&approachSectorArrival(polygon,coordinates);
  if(arrival){const clipped=clipLineAtArrival(coordinates,arrival.coordinate);
    if(clipped.reached&&clipped.coordinates.length>=2)return {type:'LineString' as const,coordinates:clipped.coordinates};}
  return {type:'LineString' as const,coordinates};
}
