// Regional processing grids.
//
// A region's detection work is divided into square cells on a metric grid in the region's own projected coordinate
// system. Cells are stable: the same ground is always the same cell, whatever dataset or detector looks at it. A job
// reads its cell plus an overlap margin, and a detection belongs to exactly one cell — the one containing its centre
// — so objects on a boundary are neither lost nor reported twice.
import {z} from 'zod';
import type {Projector} from './coordinate-systems.js';

export const ProcessingGridSchema=z.object({
  /** The projected coordinate system the grid is laid out in. */
  crs:z.string().regex(/^(EPSG:[0-9]{4,6}|REGION:[A-Za-z0-9][A-Za-z0-9._-]{0,79})$/u),
  cellSizeMetres:z.number().int().min(16).max(100_000),
  /** Grid origin in projected metres. Cell (0,0) has its lower-left corner here. */
  originX:z.number().finite().default(0),originY:z.number().finite().default(0),
  /** How far beyond its own cell a job reads, so objects cut by a boundary are seen whole. */
  overlapMetres:z.number().min(0).max(10_000).default(0),
}).strict().refine(grid=>grid.overlapMetres*2<grid.cellSizeMetres,'The overlap margin must be less than half a cell');
export type ProcessingGrid=z.infer<typeof ProcessingGridSchema>;
export interface Cell{x:number;y:number}
export type Bounds=[minX:number,minY:number,maxX:number,maxY:number];
type Pair=readonly [number,number];
type Ring=readonly Pair[];
/** Outer rings with holes, longitude first: the coordinates of a GeoJSON MultiPolygon. */
export type Area=readonly (readonly Ring[])[];

export const cellKey=({x,y}:Cell)=>x+'_'+y;
export function parseCellKey(key:string):Cell{
  const match=/^(-?[0-9]{1,9})_(-?[0-9]{1,9})$/u.exec(key);
  if(!match)throw Error('Invalid cell key');
  return {x:Number(match[1]),y:Number(match[2])};
}
/** The cell that owns a projected point. Lower and left edges belong to the cell; upper and right to its neighbour. */
export function cellOf(grid:ProcessingGrid,[x,y]:Pair):Cell{
  return {x:Math.floor((x-grid.originX)/grid.cellSizeMetres),y:Math.floor((y-grid.originY)/grid.cellSizeMetres)};
}
export const cellAt=(grid:ProcessingGrid,projector:Projector,lonLat:Pair)=>cellOf(grid,projector.forward(lonLat));
export function cellBounds(grid:ProcessingGrid,{x,y}:Cell):Bounds{
  const size=grid.cellSizeMetres;
  return [grid.originX+x*size,grid.originY+y*size,grid.originX+(x+1)*size,grid.originY+(y+1)*size];
}
/** What a job for this cell reads: the cell and its overlap margin. */
export function cellWindow(grid:ProcessingGrid,cell:Cell):Bounds{
  const [minX,minY,maxX,maxY]=cellBounds(grid,cell),margin=grid.overlapMetres;
  return [minX-margin,minY-margin,maxX+margin,maxY+margin];
}
/** Whether a detection found while processing this cell (possibly in its margin) is this cell's to report. */
export function ownsPoint(grid:ProcessingGrid,cell:Cell,projected:Pair){
  const owner=cellOf(grid,projected);
  return owner.x===cell.x&&owner.y===cell.y;
}
/** The cell outline in longitude and latitude, with each side subdivided so it follows the projection. */
export function cellRing(grid:ProcessingGrid,projector:Projector,cell:Cell,segments=4):[number,number][]{
  const [minX,minY,maxX,maxY]=cellBounds(grid,cell),corners:[number,number][]=[[minX,minY],[maxX,minY],[maxX,maxY],[minX,maxY]];
  const ring:[number,number][]=[];
  for(let side=0;side<4;side++){
    const from=corners[side]!,to=corners[(side+1)%4]!;
    for(let step=0;step<segments;step++)ring.push(projector.inverse([from[0]+(to[0]-from[0])*step/segments,from[1]+(to[1]-from[1])*step/segments]));
  }
  ring.push(ring[0]!);
  return ring;
}

const inRing=(ring:Ring,[x,y]:Pair)=>{
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [ax,ay]=ring[i]!,[bx,by]=ring[j]!;
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
  }
  return inside;
};
const inPolygon=(polygon:readonly Ring[],point:Pair)=>inRing(polygon[0]!,point)&&!polygon.slice(1).some(hole=>inRing(hole,point));
const cross=(a:Pair,b:Pair,c:Pair)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const segmentsMeet=(a:Pair,b:Pair,c:Pair,d:Pair)=>{
  const d1=cross(c,d,a),d2=cross(c,d,b),d3=cross(a,b,c),d4=cross(a,b,d);
  return ((d1>0&&d2<0)||(d1<0&&d2>0))&&((d3>0&&d4<0)||(d3<0&&d4>0));
};
function rectangleMeets(polygon:readonly Ring[],[minX,minY,maxX,maxY]:Bounds){
  const corners:Pair[]=[[minX,minY],[maxX,minY],[maxX,maxY],[minX,maxY]];
  if(polygon[0]!.some(([x,y])=>x>=minX&&x<maxX&&y>=minY&&y<maxY))return true;
  for(const ring of polygon)for(let i=1;i<ring.length;i++)
    for(let side=0;side<4;side++)if(segmentsMeet(ring[i-1]!,ring[i]!,corners[side]!,corners[(side+1)%4]!))return true;
  // No boundary crosses the cell: it is wholly inside the polygon (and outside every hole) or wholly outside.
  return inPolygon(polygon,[(minX+maxX)/2,(minY+maxY)/2]);
}
/** Project an area into grid metres, subdividing long edges first so straight lines stay where they were drawn. */
export function projectArea(projector:Projector,area:Area,stepDegrees=0.02):[number,number][][][]{
  return area.map(polygon=>polygon.map(ring=>{
    const projected:[number,number][]=[];
    for(let i=0;i<ring.length;i++){
      const from=ring[i]!,to=ring[i+1];
      projected.push(projector.forward(from));
      if(!to)continue;
      const parts=Math.min(2000,Math.ceil(Math.max(Math.abs(to[0]-from[0]),Math.abs(to[1]-from[1]))/stepDegrees));
      for(let part=1;part<parts;part++)projected.push(projector.forward([from[0]+(to[0]-from[0])*part/parts,from[1]+(to[1]-from[1])*part/parts]));
    }
    return projected;
  }));
}
/**
 * Every cell that touches an area given in longitude and latitude, in a stable order (south to north, west to east).
 * Stops at the limit and says so, rather than silently returning part of the answer.
 */
export function cellsCovering(grid:ProcessingGrid,projector:Projector,area:Area,limit=50_000):{cells:Cell[];truncated:boolean}{
  const cells=new Map<string,Cell>();
  let truncated=false;
  for(const polygon of projectArea(projector,area)){
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const [x,y] of polygon[0]!){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
    if(!Number.isFinite(minX))continue;
    const from=cellOf(grid,[minX,minY]),to=cellOf(grid,[maxX,maxY]);
    for(let y=from.y;y<=to.y&&!truncated;y++)for(let x=from.x;x<=to.x;x++){
      const cell={x,y};
      if(cells.has(cellKey(cell))||!rectangleMeets(polygon,cellBounds(grid,cell)))continue;
      if(cells.size>=limit){truncated=true;break;}
      cells.set(cellKey(cell),cell);
    }
  }
  return {cells:[...cells.values()].sort((a,b)=>a.y-b.y||a.x-b.x),truncated};
}
