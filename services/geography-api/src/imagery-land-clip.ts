import type {MapWaterReader} from '@topomare/geography-map-delivery';
import sharp from 'sharp';
import type {DatabasePool} from './database.js';
import {budgetOverlayTileRead} from './map-read-budget.js';
import {MemoryBoundedCache} from './memory-bounded-cache.js';
const SIZE=256;
type Mask={kind:'pass'}|{kind:'empty'}|{kind:'mask';png:Buffer};
const MASK_SQL=`WITH box AS NOT MATERIALIZED(SELECT ST_TileEnvelope($2,$3,$4) g)
  SELECT kind,ST_AsSVG(ST_AsMVTGeom(geometry,box.g,${SIZE},8,true),0,1) svg FROM rockexplorer.icnf_terrestrial_mask_parts p,box
  WHERE mask_id=$1 AND p.geometry&&box.g ORDER BY kind LIMIT 30000`;
/** How far past the official boundary imagery may reach, in map units (about 80 m in Portugal).
 * The map's water sets the coast; this only stops imagery running on into Spain. */
const BOUNDARY_MARGIN=100;
const LAND_SQL=`WITH box AS NOT MATERIALIZED(SELECT ST_TileEnvelope($2,$3,$4) g)
  SELECT 'land' kind,ST_AsSVG(ST_AsMVTGeom(ST_Buffer(geometry,${BOUNDARY_MARGIN}),box.g,${SIZE},8,true),0,1) svg FROM rockexplorer.icnf_terrestrial_mask_parts p,box
  WHERE mask_id=$1 AND kind='land' AND p.geometry&&ST_Expand(box.g,${BOUNDARY_MARGIN}) LIMIT 30000`;
const ACTIVE_MASK_SQL=`SELECT r.terrestrial_mask_id id,(SELECT ST_Extent(ST_Transform(geometry,4326))::text FROM rockexplorer.icnf_terrestrial_mask_parts m WHERE m.mask_id=r.terrestrial_mask_id AND kind='water') extent
  FROM rockexplorer.icnf_overlay_activation a JOIN rockexplorer.icnf_overlay_releases r ON r.id=a.release_id WHERE a.singleton LIMIT 1`;
type Query=Pick<DatabasePool,'query'>;
export type MaskRow={kind:string;svg:string|null};
/** Land drawn white, then water drawn black: parts need no union, which fails on national geometry. */
export function maskSvg(rows:readonly MaskRow[],mapWater:readonly string[]=[]){
  const paths=rows.flatMap(row=>row.svg?[`<path d="${row.svg}" fill="${row.kind==='water'?'#000':'#fff'}" fill-rule="evenodd"/>`]:[]);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}"><rect width="${SIZE}" height="${SIZE}" fill="#000"/><g transform="scale(1,-1)">${paths.join('')}</g>${mapWater.map(d=>`<path d="${d}" fill="#000" fill-rule="evenodd"/>`).join('')}</svg>`;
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
/** Cuts imagery at delivery where the map itself draws water, so a photo never stops short of the
 * land the map shows. Without a map water source it falls back to the official land mask, which
 * sits up to about 40 m inside the drawn coast. A mask failure serves the photo. */
export class ImageryLandClip {
  private readonly masks=new MemoryBoundedCache<Mask>(48*1024**2,8192,6*60*60_000);
  private active:Promise<{id:string;extent:{west:number;south:number;east:number;north:number}}|undefined>|undefined;
  constructor(private readonly pool:DatabasePool,private readonly mapWater?:Pick<MapWaterReader,'paths'>){}
  private activeMask(){
    return this.active??=(async()=>{
      const row=(await (this.pool as Query).query<{id:string;extent:string|null}>(ACTIVE_MASK_SQL)).rows[0];
      const m=/BOX\((\S+) (\S+),(\S+) (\S+)\)/u.exec(row?.extent??'');
      if(!row||!m){this.active=undefined;return undefined;}
      return {id:row.id,extent:{west:Number(m[1]),south:Number(m[2]),east:Number(m[3]),north:Number(m[4])}};
    })().catch(error=>{this.active=undefined;throw error;});
  }
  private async mask(z:number,x:number,y:number):Promise<Mask>{
    const active=await this.activeMask();if(!active)return {kind:'pass'};
    const bounds=tileLonLatBounds(z,x,y),e=active.extent;
    // Azores and Madeira are outside the mainland mask and keep their photos.
    if(bounds.east<e.west||bounds.west>e.east||bounds.north<e.south||bounds.south>e.north)return {kind:'pass'};
    const key=`${active.id}:${this.mapWater?'map':'official'}:${z}/${x}/${y}`,hit=this.masks.get(key);if(hit)return hit;
    const rows=await budgetOverlayTileRead(this.pool,async()=>(await (this.pool as Query).query<MaskRow>(this.mapWater?LAND_SQL:MASK_SQL,[active.id,z,x,y])).rows,AbortSignal.timeout(20000));
    const mask=await buildMask(rows,await this.mapWater?.paths(z,x,y));this.masks.set(key,mask,mask.kind==='mask'?mask.png.length+128:128);return mask;
  }
  async apply(bytes:Buffer,z:number,x:number,y:number):Promise<Buffer>{
    if(!bytes.length)return bytes;
    try{return await clipToMask(bytes,await this.mask(z,x,y));}catch{return bytes;}
  }
}
