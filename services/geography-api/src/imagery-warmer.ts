import {z} from 'zod';
import type {NationalTileService} from '@topomare/geography-map-delivery';
import {ProjectionError} from './errors.js';

/** Areas an application wants viewable without a cold provider render. */
export const ImageryWarmRequestSchema=z.object({
  areas:z.array(z.object({
    west:z.number().min(-180).max(180),south:z.number().min(-85).max(85),east:z.number().min(-180).max(180),north:z.number().min(-85).max(85),
    minimumZoom:z.number().int().min(0).max(20),maximumZoom:z.number().int().min(0).max(20),
  }).strict().refine(a=>a.west<a.east&&a.south<a.north&&a.minimumZoom<=a.maximumZoom,'invalid warm area')).min(1).max(2000),
}).strict();
export type ImageryWarmRequest=z.infer<typeof ImageryWarmRequestSchema>;

export const WARM_REQUEST_TILE_LIMIT=100_000;
export const WARM_QUEUE_LIMIT=250_000;
type Tile=[number,number,number];

export function tilesForArea(area:ImageryWarmRequest['areas'][number]):Tile[]{
  const result:Tile[]=[];
  for(let zoom=area.minimumZoom;zoom<=area.maximumZoom;zoom++){
    const n=2**zoom,column=(lon:number)=>Math.min(n-1,Math.max(0,Math.floor((lon+180)/360*n)));
    const row=(lat:number)=>{const r=lat*Math.PI/180;return Math.min(n-1,Math.max(0,Math.floor((1-Math.asinh(Math.tan(r))/Math.PI)/2*n)));};
    for(let x=column(area.west);x<=column(area.east);x++)for(let y=row(area.north);y<=row(area.south);y++){
      result.push([zoom,x,y]);if(result.length>WARM_REQUEST_TILE_LIMIT)throw new ProjectionError('warm_request_too_large',413);
    }
  }
  return result;
}

export type WarmStatus={queued:number;running:boolean;processed:number;stored:number;cached:number;uncovered:number;partial:number;failed:number;lastError:string|null};

/**
 * Renders orthophoto tiles into the shared cache one at a time, only while no
 * viewer is waiting for a render, and paced so the national provider sees a
 * light, steady load. Both delivery variants are warmed: the plain catalog
 * mosaic (RockDB) and the mosaic with the current local publication (Rockdev).
 * The queue is memory-only; applications repeat their requests periodically.
 */
export class ImageryWarmer {
  private readonly queue=new Map<string,Tile>();
  private running=false;
  private readonly counts={processed:0,stored:0,cached:0,uncovered:0,partial:0,failed:0};
  private lastError:string|null=null;
  private localRevision:{value:string|undefined;at:number}|undefined;
  constructor(private readonly tiles:Pick<NationalTileService,'warmTile'|'busy'|'catalog'>,
    private readonly currentLocalRevision:()=>Promise<string>,
    private readonly timing={idleWaitMs:500,paceMs:250,backoffMs:300_000,sleep:(ms:number)=>new Promise<void>(r=>setTimeout(r,ms))}){}
  status():WarmStatus{return {queued:this.queue.size,running:this.running,...this.counts,lastError:this.lastError};}
  enqueue(raw:unknown):{accepted:number;queued:number}{
    const request=ImageryWarmRequestSchema.parse(raw),seen=new Map<string,Tile>();
    for(const area of request.areas)for(const tile of tilesForArea(area)){
      seen.set(tile.join('/'),tile);if(seen.size>WARM_REQUEST_TILE_LIMIT)throw new ProjectionError('warm_request_too_large',413);
    }
    let accepted=0;
    for(const [key,tile] of seen){if(this.queue.has(key))continue;if(this.queue.size>=WARM_QUEUE_LIMIT)break;this.queue.set(key,tile);accepted++;}
    if(!this.running)void this.drain();
    return {accepted,queued:this.queue.size};
  }
  private source(){
    const source=this.tiles.catalog.sources.find(s=>s.sourceId==='ortofotos'&&s.kind==='XYZ_RASTER'&&'mosaic' in s&&s.mosaic);
    return source&&'maximumZoom' in source?{version:source.sourceVersion,minimumZoom:source.minimumZoom,maximumZoom:source.maximumZoom}:undefined;
  }
  private async variants():Promise<(string|undefined)[]>{
    if(!this.localRevision||this.localRevision.at<Date.now()-600_000){
      let value:string|undefined;try{value=await this.currentLocalRevision();}catch{value=this.localRevision?.value;}
      this.localRevision={value,at:Date.now()};
    }
    return this.localRevision.value===undefined?[undefined]:[undefined,this.localRevision.value];
  }
  private async drain(){
    this.running=true;let failures=0;
    try{
      while(this.queue.size){
        if(this.tiles.busy()){await this.timing.sleep(this.timing.idleWaitMs);continue;}
        const [key,[z,x,y]]=this.queue.entries().next().value as [string,Tile];this.queue.delete(key);
        const source=this.source();if(!source){this.queue.clear();break;}
        if(z<source.minimumZoom||z>source.maximumZoom){this.counts.processed++;this.counts.uncovered++;continue;}
        let rendered=false;
        for(const local of await this.variants()){
          try{
            const outcome=await this.tiles.warmTile('ortofotos',source.version,z,x,y,local);
            this.counts[outcome]++;rendered||=outcome==='stored'||outcome==='partial';
            if(outcome==='partial'){failures++;this.lastError='partial_provider_outage';}else failures=0;
          }catch(error){
            this.counts.failed++;failures++;this.lastError=error instanceof Error?error.message.slice(0,120):'warm_failed';rendered=true;
          }
        }
        this.counts.processed++;
        // A failing provider is not hammered: pause and keep the rest queued.
        if(failures>=5){failures=0;await this.timing.sleep(this.timing.backoffMs);}
        else if(rendered)await this.timing.sleep(this.timing.paceMs);
      }
    }finally{this.running=false;}
  }
}
