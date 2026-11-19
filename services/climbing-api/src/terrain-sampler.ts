import {inflateSync} from 'node:zlib';
import {PMTiles,type Source,type RangeResponse} from 'pmtiles';
import type {ApproachElevationPoint} from '../../../dist/climbing/approach-metrics.js';

/** The pinned DTM the owner samples approach profiles from (approach derivations, 2026-11-19): read through the geography
 * service's existing bounded, read-only GET /v1/archives/:file, with the owner's geography credential. The archive name
 * carries its sha256 (content-addressed), which every metric's basis records. Read-only, bounded and cached. */
export type TerrainPin={sourceId:string;file:string;sha256:string;slopeMethod:'DTM_DERIVED_10M'};
export interface TerrainSampler{readonly pin:TerrainPin;
  /** Tile reads refused (budget) or failed (network) so far: a measurement taken while this grew is incomplete and must be
   * retried, not stored. A tile the archive does not have is not a failure (no terrain there). */
  failures():number;
  /** Height in metres at each point, or null where the DTM has no value or the read budget ran out. */
  heights(points:readonly ApproachElevationPoint[]):Promise<(number|null)[]>;
  /** Slopes (degrees) of the ground beside each point: perpendicular offsets on both sides, within `besideMetres`. */
  besideSlopes(points:readonly ApproachElevationPoint[],besideMetres:number):Promise<(number|null)[][]>;}

const RANGE_LIMIT=16*1024**2,TILE_CACHE=128,CALL_TIMEOUT_MS=15_000;
export function terrainPinFromEnvironment():TerrainPin|undefined{
  const file=process.env.CLIMBING_TERRAIN_ARCHIVE,sourceId=process.env.CLIMBING_TERRAIN_SOURCE_ID;if(!file)return undefined;
  const match=/^[A-Za-z0-9][A-Za-z0-9._-]*-([a-f0-9]{64})\.pmtiles$/u.exec(file);
  if(!match||!sourceId)throw Error('CLIMBING_TERRAIN_ARCHIVE must name a content-addressed .pmtiles archive, with CLIMBING_TERRAIN_SOURCE_ID');
  return {sourceId,file,sha256:match[1]!,slopeMethod:'DTM_DERIVED_10M'};
}
/** A pmtiles Source over the geography service's bounded archive ranges. */
export class GeographyArchiveSource implements Source{
  constructor(private readonly origin:string,private readonly token:string,private readonly file:string,private readonly fetcher:typeof fetch=fetch){}
  getKey(){return this.file;}
  async getBytes(offset:number,length:number,signal?:AbortSignal):Promise<RangeResponse>{
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1)throw Error('Invalid terrain range');
    const chunk=Math.min(length,RANGE_LIMIT);
    const response=await this.fetcher(new URL('/v1/archives/'+encodeURIComponent(this.file),this.origin),{headers:{authorization:'Bearer '+this.token,
      range:`bytes=${offset}-${offset+chunk-1}`},signal:signal??AbortSignal.timeout(CALL_TIMEOUT_MS)});
    if(response.status!==206)throw Error(`terrain archive range ${response.status}`);
    const etag=response.headers.get('etag');return {data:await response.arrayBuffer(),...(etag?{etag}:{})};
  }
}

/** Decodes an 8-bit, non-interlaced RGB or RGBA PNG to RGB(A) bytes (terrarium tiles). */
export function decodePng(bytes:Uint8Array):{width:number;height:number;channels:3|4;pixels:Uint8Array}{
  const view=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(view.readUInt32BE(0)!==0x89504e47||view.readUInt32BE(4)!==0x0d0a1a0a)throw Error('Not a PNG');
  let offset=8,width=0,height=0,channels:3|4=3;const idat:Buffer[]=[];
  while(offset<view.length){
    const length=view.readUInt32BE(offset),type=view.toString('ascii',offset+4,offset+8),data=view.subarray(offset+8,offset+8+length);
    if(type==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);const depth=data[8],color=data[9],interlace=data[12];
      if(depth!==8||(color!==2&&color!==6)||interlace!==0)throw Error('Unsupported PNG layout');channels=color===6?4:3;}
    else if(type==='IDAT')idat.push(data);else if(type==='IEND')break;
    offset+=12+length;
  }
  if(!width||!height||width>4096||height>4096)throw Error('Unsupported PNG size');
  const raw=inflateSync(Buffer.concat(idat)),stride=width*channels,pixels=new Uint8Array(height*stride);
  for(let y=0;y<height;y++){
    const filter=raw[y*(stride+1)]!,line=raw.subarray(y*(stride+1)+1,(y+1)*(stride+1)),out=pixels.subarray(y*stride,(y+1)*stride),up=y?pixels.subarray((y-1)*stride,y*stride):undefined;
    for(let i=0;i<stride;i++){
      const a=i>=channels?out[i-channels]!:0,b=up?up[i]!:0,c=up&&i>=channels?up[i-channels]!:0,x=line[i]!;
      out[i]=filter===0?x:filter===1?(x+a)&255:filter===2?(x+b)&255:filter===3?(x+((a+b)>>1))&255:
        filter===4?(x+(()=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;})())&255:(()=>{throw Error('Bad PNG filter');})();
    }
  }
  return {width,height,channels,pixels};
}
/** Terrarium encoding: height = R·256 + G + B/256 − 32768; alpha 0 means no value. */
export function terrariumHeights(png:ReturnType<typeof decodePng>):Float32Array{
  const out=new Float32Array(png.width*png.height);
  for(let i=0;i<out.length;i++){const p=i*png.channels;
    out[i]=png.channels===4&&png.pixels[p+3]===0?Number.NaN:png.pixels[p]!*256+png.pixels[p+1]!+png.pixels[p+2]!/256-32768;}
  return out;
}

/** Samples the pinned DTM at its finest zoom with bilinear interpolation. One instance per pass: its tile budget bounds
 * the reads a pass can make, and a tile that cannot be read leaves its points null (never guessed). */
export class PmtilesTerrainSampler implements TerrainSampler{
  private readonly tiles=new Map<string,Promise<Float32Array|null>>();private reads=0;private failed=0;private header?:Promise<{maxZoom:number;tileSize:number}>;
  constructor(readonly pin:TerrainPin,private readonly archive:PMTiles,private readonly budgetTiles=512){}
  failures(){return this.failed;}
  private meta(){return this.header??=this.archive.getHeader().then(h=>({maxZoom:h.maxZoom,tileSize:256}));}
  private tile(z:number,x:number,y:number){
    const key=`${z}/${x}/${y}`;let cached=this.tiles.get(key);
    if(!cached){
      if(this.reads>=this.budgetTiles){this.failed++;return Promise.resolve(null);}this.reads++;
      cached=this.archive.getZxy(z,x,y).then(tile=>tile?terrariumHeights(decodePng(new Uint8Array(tile.data))):null)
        .catch(()=>{this.failed++;this.tiles.delete(key);return null;});
      this.tiles.set(key,cached);while(this.tiles.size>TILE_CACHE)this.tiles.delete(this.tiles.keys().next().value!);
    }
    return cached;
  }
  private async height(lon:number,lat:number):Promise<number|null>{
    const {maxZoom:z,tileSize:size}=await this.meta(),world=size*2**z;
    const r=Math.max(-85.0511,Math.min(85.0511,lat))*Math.PI/180;
    const px=(lon+180)/360*world-0.5,py=(1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*world-0.5;
    const x0=Math.floor(px),y0=Math.floor(py),fx=px-x0,fy=py-y0;
    const at=async(x:number,y:number)=>{if(x<0||y<0||x>=world||y>=world)return Number.NaN;
      const t=await this.tile(z,Math.floor(x/size),Math.floor(y/size));return t?t[(y%size)*size+(x%size)]!:Number.NaN;};
    const [a,b,c,d]=await Promise.all([at(x0,y0),at(x0+1,y0),at(x0,y0+1),at(x0+1,y0+1)]);
    const h=(a*(1-fx)+b*fx)*(1-fy)+(c*(1-fx)+d*fx)*fy;return Number.isFinite(h)?h:null;
  }
  async heights(points:readonly ApproachElevationPoint[]){return Promise.all(points.map(p=>this.height(p.coordinate[0],p.coordinate[1])));}
  /** Slope from central differences one DTM cell (10 m) apart, at offsets of half and all of `besideMetres` on each side. */
  async besideSlopes(points:readonly ApproachElevationPoint[],besideMetres:number){
    const cell=10,metresLat=111_320;
    const offset=(p:[number,number],east:number,north:number):[number,number]=>[p[0]+east/(metresLat*Math.cos(p[1]*Math.PI/180)),p[1]+north/metresLat];
    const slope=async(p:[number,number])=>{const [e,w,n,s]=await Promise.all([offset(p,cell,0),offset(p,-cell,0),offset(p,0,cell),offset(p,0,-cell)].map(q=>this.height(q[0],q[1])));
      if(e==null||w==null||n==null||s==null)return null;return Math.atan(Math.hypot((e-w)/(2*cell),(n-s)/(2*cell)))*180/Math.PI;};
    return Promise.all(points.map(async(p,i)=>{
      const a=points[Math.max(0,i-1)]!.coordinate,b=points[Math.min(points.length-1,i+1)]!.coordinate;
      const dx=(b[0]-a[0])*metresLat*Math.cos(p.coordinate[1]*Math.PI/180),dy=(b[1]-a[1])*metresLat,len=Math.hypot(dx,dy)||1;
      const nx=-dy/len,ny=dx/len;
      return Promise.all([besideMetres/2,besideMetres,-besideMetres/2,-besideMetres].map(d=>slope(offset(p.coordinate as [number,number],nx*d,ny*d))));
    }));
  }
}
export function geographyTerrainSampler(pin:TerrainPin,origin:string,token:string,fetcher?:typeof fetch):TerrainSampler{
  return new PmtilesTerrainSampler(pin,new PMTiles(new GeographyArchiveSource(origin,token,pin.file,fetcher)));
}
/** `CLIMBING_TERRAIN_ARCHIVE` + `CLIMBING_TERRAIN_SOURCE_ID` pin the DTM; it is read with the same CLIMBING_GEOGRAPHY_*
 * origin and credential as the approach network. Without them approach metrics stay UNKNOWN (reported once). Each call of
 * the returned factory is one pass's sampler, with its own read budget. */
export async function terrainFromEnvironment(readPrivate:(name:string,maximum:number)=>Promise<string>,
  log:(event:Record<string,unknown>)=>void=event=>console.error(JSON.stringify(event))):Promise<(()=>TerrainSampler)|undefined>{
  const pin=terrainPinFromEnvironment(),origin=process.env.CLIMBING_GEOGRAPHY_ORIGIN;
  if(!pin||!origin||!process.env.CLIMBING_GEOGRAPHY_TOKEN_FILE){log({event:'climbing-terrain-unconfigured'});return undefined;}
  const token=(await readPrivate('CLIMBING_GEOGRAPHY_TOKEN_FILE',512)).trim();
  return ()=>geographyTerrainSampler(pin,origin,token);
}
