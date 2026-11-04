/** Offline bundles on the device: a directory in origin-private storage holding one
 * part file per bundle plus a small marker that publishes it once it is verified.
 * Downloads resume from the part file's size through HTTP ranges. */
export const BUNDLE_CHUNK_BYTES=8*1024*1024;
export async function bundleDirectory(name:string):Promise<FileSystemDirectoryHandle>{
  return (await navigator.storage.getDirectory()).getDirectoryHandle(name,{create:true});
}
export async function exactBytes(response:Response,length:number):Promise<Uint8Array<ArrayBuffer>>{
  if(!response.body)throw new Error('Map download response has no body');
  const reader=response.body.getReader();
  const bytes=new Uint8Array(length);
  let used=0;
  try{
    for(;;){
      const part=await reader.read();
      if(part.done)break;
      if(used+part.value.byteLength>length)throw new Error('Map range exceeded its bound');
      bytes.set(part.value,used);
      used+=part.value.byteLength;
    }
  }catch(error){await reader.cancel().catch(()=>undefined);throw error;}
  finally{reader.releaseLock();}
  if(used!==length)throw new Error('Map range was truncated');
  return bytes;
}
/** Every marker in the directory that the application accepts, newest first. */
export async function installedBundles<T extends {installedAt:string}>(root:FileSystemDirectoryHandle,accept:(name:string,value:unknown)=>value is T):Promise<T[]>{
  const result:T[]=[];
  for await(const [name,handle] of (root as FileSystemDirectoryHandle&{entries():AsyncIterableIterator<[string,FileSystemHandle]>}).entries()){
    if(handle.kind!=='file'||!name.endsWith('.json'))continue;
    try{
      const file=await(handle as FileSystemFileHandle).getFile();if(file.size>65536)continue;
      const value:unknown=JSON.parse(await file.text());
      if(accept(name,value))result.push(value);
    }catch{/* An interrupted metadata write cannot publish a bundle. */}
  }
  return result.sort((a,b)=>b.installedAt.localeCompare(a.installedAt));
}
export async function publishBundle(root:FileSystemDirectoryHandle,markerName:string,marker:object):Promise<void>{
  const handle=await root.getFileHandle(markerName,{create:true});
  const writable=await handle.createWritable();
  try{await writable.write(JSON.stringify(marker));await writable.close();}
  catch(error){await writable.abort();throw error;}
}
/** Copies a file the user chose into the directory, in chunks, reporting progress. */
export async function storeBundleFile(root:FileSystemDirectoryHandle,partName:string,file:Blob,onProgress?:(done:number,total:number)=>void):Promise<void>{
  const handle=await root.getFileHandle(partName,{create:true});
  const writable=await handle.createWritable();
  try{
    for(let offset=0;offset<file.size;offset+=BUNDLE_CHUNK_BYTES){
      await writable.write(file.slice(offset,Math.min(offset+BUNDLE_CHUNK_BYTES,file.size)));
      onProgress?.(Math.min(offset+BUNDLE_CHUNK_BYTES,file.size),file.size);
    }
    await writable.close();
  }catch(error){await writable.abort();throw error;}
}
/** Downloads the rest of a bundle into its part file through resumable ranges and
 * returns the complete file. `fetchRange` performs the application's authenticated request. */
export async function resumeBundleDownload(root:FileSystemDirectoryHandle,partName:string,byteSize:number,
  fetchRange:(range:{offset:number;end:number})=>Promise<Response>,onProgress?:(done:number,total:number)=>void):Promise<File>{
  const handle=await root.getFileHandle(partName,{create:true});
  let offset=(await handle.getFile()).size;
  if(offset>byteSize)throw new Error('The partial map is larger than the published area');
  const storage=await navigator.storage.estimate();
  if(storage.quota!==undefined&&storage.usage!==undefined&&storage.quota-storage.usage<byteSize-offset)
    throw new Error('There is not enough browser storage to save this area');
  while(offset<byteSize){
    const end=Math.min(offset+BUNDLE_CHUNK_BYTES,byteSize)-1;
    const response=await fetchRange({offset,end});
    if(response.status!==206||response.headers.get('content-range')!==`bytes ${offset}-${end}/${byteSize}`)
      throw new Error('Map server did not return the requested resumable range');
    const bytes=await exactBytes(response,end-offset+1);
    const writable=await handle.createWritable({keepExistingData:true});
    try{await writable.seek(offset);await writable.write(bytes);await writable.close();}
    catch(error){await writable.abort();throw error;}
    offset+=bytes.byteLength;
    onProgress?.(offset,byteSize);
  }
  return handle.getFile();
}
