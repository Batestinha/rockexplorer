import type {ClimbingRecord} from './model.js';
import {withoutSpurs} from '../map/approach-clip.js';
import {terminalLine} from './approach-terminal.js';

/** Resolve only the authorized graph. The displayed complete approach is the line the owner stores: its authored
 * segments, cut where they first enter the owning sector, or finished by the generated extension (its last segment)
 * that reaches the sector's published outline. Nothing is added or clipped here. */
export function approachGeometry(record:ClimbingRecord,records:ReadonlyMap<string,ClimbingRecord>){
  if(record.kind!=='APPROACH'||!record.sectorId)return null;
  const owner=records.get(record.sectorId);
  if(!owner||owner.kind!=='SECTOR'||owner.stage==='ARCHIVED')return null;
  const lines:(readonly (readonly number[])[])[]=[];let end:readonly number[]|undefined;
  for(const id of record.segmentIds){
    const segment=records.get(id);
    if(!segment||segment.kind!=='PATH_SEGMENT'||segment.stage==='ARCHIVED'||!segment.line)return null;
    const points=segment.line.coordinates;
    if(end&&(end[0]!==points[0]![0]||end[1]!==points[0]![1]))return null;
    lines.push(points);end=points.at(-1);
  }
  const line=terminalLine(lines,record.approachTerminal);
  if(line.length<2)return null;
  // Hooks left by snapping the start to the way network are not part of the walk; the stored end is kept.
  return {type:'LineString' as const,coordinates:withoutSpurs(line)};
}
