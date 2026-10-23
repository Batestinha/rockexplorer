import {displayTerrainPixels} from './display-terrain-pixels.js';
const CACHE_BYTES=32*1024**2;
type Pixels=Awaited<ReturnType<typeof displayTerrainPixels>>;
const cache=new Map<string,Pixels>();let size=0;
// Only one job is admitted at a time by the owner; no decode fan-out here.
self.onmessage=async(event:MessageEvent<{id:number;bytes:ArrayBuffer}>)=>{
  const {id,bytes}=event.data;
  try{
    if(!(bytes instanceof ArrayBuffer)||bytes.byteLength>2*1024**2)throw Error('Invalid display terrain input');
    const key=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    let pixels=cache.get(key);
    if(pixels){cache.delete(key);cache.set(key,pixels);}
    else{
      pixels=await displayTerrainPixels(new Uint8Array(bytes));
      while(size+pixels.data.byteLength>CACHE_BYTES&&cache.size){const oldest=cache.keys().next().value!;size-=cache.get(oldest)!.data.byteLength;cache.delete(oldest);}
      cache.set(key,pixels);size+=pixels.data.byteLength;
    }
    // Each consumer owns its own bitmap. Cached RGBA is never transferred,
    // mutated by MapLibre, or reused after an ImageBitmap was closed.
    const image=await createImageBitmap(new ImageData(pixels.data,pixels.width,pixels.height),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
    (self as unknown as {postMessage:(data:unknown,transfer:Transferable[])=>void}).postMessage({id,image},[image]);
  }catch(error){self.postMessage({id,error:error instanceof Error?error.message:'Terrain decoding failed'});}
};
