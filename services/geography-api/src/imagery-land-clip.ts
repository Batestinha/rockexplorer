import {polygonBounds,type RockdevNationalMapCatalog} from '@topomare/geography-contracts';
import type {MapWaterReader} from '@topomare/geography-map-delivery';
import sharp from 'sharp';
import type {DatabasePool} from './database.js';
import {budgetOverlayTileRead} from './map-read-budget.js';
import {MemoryBoundedCache} from './memory-bounded-cache.js';
const SIZE=256;
type GeographicBounds=ReturnType<typeof polygonBounds>[number];
type Mask={kind:'pass'}|{kind:'empty'}|{kind:'mask';png:Buffer};
// Subpixel precision avoids quantizing the border to a 256-pixel staircase.
const MASK_SQL=`WITH box AS NOT MATERIALIZED(SELECT ST_TileEnvelope($2,$3,$4) g)
  SELECT kind,ST_AsSVG(ST_Scale(ST_AsMVTGeom(geometry,box.g,4096,128,true),0.0625,0.0625),0,2) svg
  FROM rockexplorer.icnf_terrestrial_mask_parts p,box
  WHERE mask_id=$1 AND p.geometry&&box.g AND (kind='land' OR $5) ORDER BY kind LIMIT 30001`;
const ACTIVE_MASK_SQL=`SELECT r.terrestrial_mask_id id
  FROM rockexplorer.icnf_overlay_activation a JOIN rockexplorer.icnf_overlay_releases r ON r.id=a.release_id WHERE a.singleton LIMIT 1`;
// ST_AsSVG negates y, and maskSvg flips it back.
const WHOLE_TILE=`M 0 0 L ${SIZE} 0 L ${SIZE} -${SIZE} L 0 -${SIZE} Z`;
type Query=Pick<DatabasePool,'query'>;
export type MaskRow={kind:string;svg:string|null};
/** Land drawn white, then water drawn black: parts need no union, which fails on national geometry. */
export function maskSvg(rows:readonly MaskRow[],mapWater:readonly string[]=[]){
  // Render same-winding parts as one path: antialiasing each subdivided piece separately
  // would leave translucent seams across otherwise solid interior tiles.
  const paths=(['land','water'] as const).map(kind=>{
    const d=rows.filter(row=>row.kind===kind&&row.svg).map(row=>row.svg).join(' ');
    return d?`<path d="${d}" fill="${kind==='water'?'#000':'#fff'}" fill-rule="nonzero"/>`:'';
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}"><rect width="${SIZE}" height="${SIZE}" fill="#000"/><g transform="scale(1,-1)">${paths.join('')}</g>${mapWater.length?`<path d="${mapWater.join(' ')}" fill="#000" fill-rule="nonzero"/>`:''}</svg>`;

}
export function tileLonLatBounds(z:number,x:number,y:number){
  const n=2**z,latitude=(row:number)=>Math.atan(Math.sinh(Math.PI*(1-2*row/n)))*180/Math.PI;
  return {west:x/n*360-180,east:(x+1)/n*360-180,north:latitude(y),south:latitude(y+1)};
}
export async function buildMask(rows:readonly MaskRow[],mapWater:readonly string[]=[]):Promise<Mask>{
  if(!rows.length)return {kind:'empty'};
  const {data}=await sharp(Buffer.from(maskSvg(rows,mapWater))).greyscale().raw().toBuffer({resolveWithObject:true});
  let min=255,max=0;for(const value of data){if(value<min)min=value;if(value>max)max=value;}
  if(min===255)return {kind:'pass'};if(max===0)return {kind:'empty'};
  return {kind:'mask',png:await sharp(data,{raw:{width:SIZE,height:SIZE,channels:1}}).png({compressionLevel:3}).toBuffer()};
}
export async function clipToMask(bytes:Buffer,mask:Mask):Promise<Buffer>{
  if(mask.kind==='pass')return bytes;
  const image=sharp(bytes),{width=SIZE,height=SIZE}=await image.metadata();
  if(mask.kind==='empty')return sharp({create:{width,height,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).png().toBuffer();
  const coverage=await sharp(mask.png).resize(width,height,{kernel:'lanczos3'}).extractChannel(0).raw().toBuffer();
  const alpha=await sharp({create:{width,height,channels:3,background:{r:0,g:0,b:0}}}).joinChannel(coverage,{raw:{width,height,channels:1}}).png().toBuffer();
  return image.ensureAlpha().composite([{input:alpha,blend:'dest-in'}]).png({compressionLevel:6}).toBuffer();
}
/** The reviewed boundary is mainland-only. Keep other catalog territories in the same mask,
 * including when a low-zoom tile contains both mainland and islands. No invented island outline. */
export function imageryOtherTerritories(catalog:RockdevNationalMapCatalog):GeographicBounds[]{
  const bounds=catalog.coverage.filter(source=>source.product==='ORTHOPHOTO'&&source.territory!=='MAINLAND').flatMap(source=>polygonBounds(source.coverage));
  return [...new Map(bounds.map(b=>[b.join(','),b])).values()];
}
function territoryPaths(bounds:readonly GeographicBounds[],z:number,x:number,y:number):MaskRow[]{
  const n=2**z,px=(lon:number)=>(lon/360+0.5)*n*SIZE-x*SIZE,
    py=(lat:number)=>(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n*SIZE-y*SIZE;
  return bounds.flatMap(([w,s,e,north])=>{
    const left=Math.max(0,px(w)),right=Math.min(SIZE,px(e)),top=Math.max(0,py(north)),bottom=Math.min(SIZE,py(s));
    return right>left&&bottom>top?[{kind:'land',svg:`M${left} ${-top}H${right}V${-bottom}H${left}Z`}]:[];
  });
}
/** One delivery mask: the complete national boundary plus the water drawn by the map.
 * Reuses retained indexed parts, never rewrites warmed imagery, and leaves source bytes intact.
 * A failed boundary read falls back to map water; a failed water read uses retained water parts. */
export class ImageryLandClip {
  private readonly masks=new MemoryBoundedCache<Mask>(48*1024**2,8192,6*60*60_000);
  private readonly pending=new Map<string,Promise<Mask>>();
  private active:Promise<{id:string}|undefined>|undefined;
  private refreshAt=0;
  constructor(private readonly pool:DatabasePool,private readonly mapWater?:Pick<MapWaterReader,'paths'>,
    private readonly otherTerritories:readonly GeographicBounds[]=[]){ }
  private activeMask(){
    if(this.active&&Date.now()<this.refreshAt)return this.active;
    this.refreshAt=Date.now()+5*60_000;
    this.active=budgetOverlayTileRead(this.pool,async()=>{
      const row=(await (this.pool as Query).query<{id:string}>(ACTIVE_MASK_SQL)).rows[0];
      return row?.id?{id:row.id}:undefined;
    },AbortSignal.timeout(20000)).catch(()=>{this.refreshAt=Date.now()+30_000;return undefined;});
    return this.active;
  }
  private async mask(z:number,x:number,y:number):Promise<Mask>{
    const active=await this.activeMask(),key=`${active?.id??'map-only'}:${z}/${x}/${y}`;
    const hit=this.masks.get(key);if(hit)return hit;
    const running=this.pending.get(key);if(running)return running;
    if(this.pending.size>=128)throw Error('imagery_mask_busy');
    const work=budgetOverlayTileRead(this.pool,async()=>{
      let water:string[]|undefined;
      try{water=await this.mapWater?.paths(z,x,y);}catch{/* Retained water is the fallback. */}
      const rows=active?(await (this.pool as Query).query<MaskRow>(MASK_SQL,[active.id,z,x,y,water===undefined])).rows:[{kind:'land',svg:WHOLE_TILE}];
      if(rows.length>30000)throw Error('imagery_mask_part_limit');
      const land=rows.filter(row=>row.kind==='land'),retainedWater=rows.filter(row=>row.kind==='water');
      const mask=await buildMask([...land,...territoryPaths(this.otherTerritories,z,x,y),...retainedWater],water??[]);
      // Transient fallback masks expire with the retry, not the six-hour successful cache.
      if(active&&(!this.mapWater||water!==undefined))this.masks.set(key,mask,mask.kind==='mask'?mask.png.length+128:128);
      return mask;
    },AbortSignal.timeout(20000));
    this.pending.set(key,work);
    try{return await work;}finally{this.pending.delete(key);}
  }
  async apply(bytes:Buffer,z:number,x:number,y:number):Promise<Buffer>{
    if(!bytes.length)return bytes;
    try{return await clipToMask(bytes,await this.mask(z,x,y));}catch{return bytes;}
  }
}
