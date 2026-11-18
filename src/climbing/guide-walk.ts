import {z} from 'zod';
import {approachMetres,ApproachCoordinateSchema,type ApproachCoordinate} from './approach-network.js';
import type {PresentedApproach} from './access-presentation.js';

/** UNVERIFIED: a straight connector Valhalla definitely could not route. A leg with basis OSM_VALHALLA walks a
 * path from OpenStreetMap that Valhalla routed between two known endpoints. */
export const WalkLegSchema=z.object({instruction:z.enum(['FOLLOW','LEFT','RIGHT','ESTIMATED','UNVERIFIED']),from:z.number().int().nonnegative(),
  to:z.number().int().positive(),metres:z.number().finite().nonnegative(),basis:z.enum(['OSM_VALHALLA']).optional()}).strict();
export const GuideWalkSchema=z.object({coordinates:z.array(ApproachCoordinateSchema).min(2).max(65536),
  legs:z.array(WalkLegSchema).min(1).max(65535)}).strict();
export type GuideWalk=z.infer<typeof GuideWalkSchema>;
const bearing=(a:ApproachCoordinate,b:ApproachCoordinate)=>Math.atan2((b[0]-a[0])*Math.cos((a[1]+b[1])*Math.PI/360),b[1]-a[1])*180/Math.PI;

/** Collapse each uncertain gap to one instruction and resume at the next mapped vertex. */
export function guideWalk({coordinates,connectorRanges,routedRanges=[],unverifiedRanges=[]}:PresentedApproach):GuideWalk{
  const legs:GuideWalk['legs']=[],ranges=new Map(connectorRanges),distances=[0];
  const unverified=new Set(unverifiedRanges.map(([from])=>from)),routedEnds=new Set(routedRanges.flat());
  for(let i=1;i<coordinates.length;i++)distances.push(distances[i-1]!+approachMetres(coordinates[i-1]!,coordinates[i]!));
  let start=0,instruction:GuideWalk['legs'][number]['instruction']='FOLLOW';
  const add=(to:number)=>{if(to>start)legs.push({instruction,from:start,to,metres:distances[to]!-distances[start]!});start=to;};
  for(let i=0;i<coordinates.length-1;i++){
    const gap=ranges.get(i);
    if(gap!==undefined){add(i);instruction=unverified.has(i)?'UNVERIFIED':'ESTIMATED';add(gap);instruction='FOLLOW';i=gap-1;continue;}
    // A Valhalla-routed walk is its own leg, so its OpenStreetMap basis can be named.
    if(routedEnds.has(i)&&i!==start){add(i);instruction='FOLLOW';}
    if(i===start||distances[i]!-distances[start]!<8||distances[i+1]!-distances[i]!<2)continue;
    const turn=(bearing(coordinates[i]!,coordinates[i+1]!)-bearing(coordinates[i-1]!,coordinates[i]!)+540)%360-180;
    if(Math.abs(turn)>=40){add(i);instruction=turn>0?'RIGHT':'LEFT';}
  }
  add(coordinates.length-1);
  for(const leg of legs)if(routedRanges.some(([from,to])=>leg.from>=from&&leg.to<=to))leg.basis='OSM_VALHALLA';
  return {coordinates,legs};
}

