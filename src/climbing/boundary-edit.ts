import {FootprintSchema,type ClimbingRecord} from './model.js';
type Footprint=NonNullable<ClimbingRecord['spatial']['footprint']>;
type Point=[number,number];

export function footprintParts(footprint:Footprint|null|undefined):Point[][][]{
  return footprint?footprint.type==='Polygon'?[footprint.coordinates]:footprint.coordinates:[];
}
export function footprintRing(footprint:Footprint|null|undefined,part=0,ring=0):Point[]{
  return (footprintParts(footprint)[part]?.[ring]?.slice(0,-1)??[]).map(point=>[...point]);
}
/** Replace the selected ring without dropping another component or a hole. */
export function editFootprintRing(footprint:Footprint|null|undefined,vertices:readonly Point[],part=0,ring=0):Footprint{
  const parts=structuredClone(footprintParts(footprint)),open=vertices.map(point=>[...point] as Point);
  if(open.length>1&&open[0]![0]===open.at(-1)![0]&&open[0]![1]===open.at(-1)![1])open.pop();
  if(open.length<3)throw Error('Add at least three boundary vertices');
  if(!parts.length&&part===0&&ring===0)parts.push([]);
  if(!parts[part]||ring<0||ring>parts[part]!.length)throw Error('The selected boundary section is unavailable');
  parts[part]![ring]=[...open,[...open[0]!]];
  return FootprintSchema.parse(footprint?.type==='MultiPolygon'||parts.length>1?{type:'MultiPolygon',coordinates:parts}:
    {type:'Polygon',coordinates:parts[0]});
}
