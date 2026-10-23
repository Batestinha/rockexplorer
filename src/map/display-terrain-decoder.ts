type Result={id:number;image?:ImageBitmap;error?:string};
type Job={id:number;png:Uint8Array;signal:AbortSignal|undefined;abort:()=>void;resolve:(image:ImageBitmap)=>void;reject:(error:unknown)=>void};
export const TERRAIN_DECODE_QUEUE_LIMIT=8;
export const TERRAIN_DECODE_CACHE_BYTES=32*1024**2;
const cancelled=()=>new DOMException('Terrain request cancelled','AbortError');

/** The renderer's image admission limit is eight, including the active decode.
 * Queued cancellation drops its PNG immediately; active cancellation never
 * transfers a late bitmap back to an abandoned tile. No unbounded worker inbox. */
export class DisplayTerrainDecoder {
  private worker:Worker|undefined;
  private queue:Job[]=[];
  private current:Job|undefined;
  private nextId=0;
  private disposed=false;
  constructor(private readonly createWorker=()=>new Worker(new URL('./display-terrain-worker.js',import.meta.url),{type:'module',name:'rockexplorer-terrain'})){}
  decode(png:Uint8Array,signal?:AbortSignal):Promise<ImageBitmap>{
    if(this.disposed)return Promise.reject(cancelled());
    if(signal?.aborted)return Promise.reject(signal.reason??cancelled());
    if(png.byteLength>2*1024**2)return Promise.reject(Error('Oversized display terrain PNG'));
    if(this.queue.length>=TERRAIN_DECODE_QUEUE_LIMIT)return Promise.reject(Error('Terrain decoder admission exceeded'));
    return new Promise((resolve,reject)=>{
      const job:Job={id:++this.nextId,png,signal,resolve,reject,abort:()=>{
        const index=this.queue.indexOf(job);if(index>=0)this.queue.splice(index,1);
        job.png=new Uint8Array(0);reject(signal?.reason??cancelled());
      }};
      signal?.addEventListener('abort',job.abort,{once:true});this.queue.push(job);this.pump();
    });
  }
  private pump(){
    if(this.current||this.disposed)return;
    const job=this.queue.shift();if(!job)return;
    this.current=job;
    try{
      if(!this.worker){
        this.worker=this.createWorker();
        this.worker.onmessage=({data}:{data:Result})=>{
          const current=this.current;
          if(!current||data.id!==current.id){data.image?.close();return;}
          this.current=undefined;current.signal?.removeEventListener('abort',current.abort);
          if(this.disposed||current.signal?.aborted){data.image?.close();current.reject(current.signal?.reason??cancelled());}
          else if(data.error)current.reject(Error(data.error));
          else if(data.image)current.resolve(data.image);
          else current.reject(Error('Invalid terrain decoder response'));
          this.pump();
        };
        this.worker.onerror=()=>this.dispose(Error('Terrain decoder worker failed'));
        this.worker.onmessageerror=()=>this.dispose(Error('Invalid terrain decoder message'));
      }
      // PMTiles can share an archive buffer: transfer a private copy only.
      const bytes=new Uint8Array(job.png).buffer;job.png=new Uint8Array(0);
      this.worker.postMessage({id:job.id,bytes},[bytes]);
    }catch(error){this.dispose(error);}
  }
  dispose(error:unknown=cancelled()){
    if(this.disposed)return;this.disposed=true;this.worker?.terminate();this.worker=undefined;
    for(const job of [...this.queue,...(this.current?[this.current]:[])]){
      job.signal?.removeEventListener('abort',job.abort);job.png=new Uint8Array(0);job.reject(error);
    }
    this.queue=[];this.current=undefined;
  }
}

let owner:DisplayTerrainDecoder|undefined,leases=0;
/** Multiple retained views share the page's one active 2D decoding worker. */
export function retainDisplayTerrainDecoder(){
  leases++;owner??=new DisplayTerrainDecoder();let released=false;
  return ()=>{if(released)return;released=true;if(--leases===0){owner?.dispose();owner=undefined;}};
}
export function activeTerrainDecoder(){return owner;}
