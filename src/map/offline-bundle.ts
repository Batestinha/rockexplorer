/** Reading an offline bundle: a normalized USTAR file whose entries are a manifest
 * followed by PMTiles archives and other frozen files. The application owns the
 * manifest's meaning and verifies each entry; this module owns the container format,
 * the PMTiles header check and the hashing of large files off the main thread. */
export const USTAR_BLOCK_BYTES=512;
function parseOctal(bytes:Uint8Array):number{
  const decoded=new TextDecoder('ascii',{fatal:true}).decode(bytes);
  if(!/^[0-7 ]*[0-7]\0? ?$/u.test(decoded))throw new Error('Offline bundle contains a malformed USTAR number');
  const digits=decoded.replaceAll('\0','').trim();
  const value=digits.length===0?0:Number.parseInt(digits,8);
  if(!Number.isSafeInteger(value)||value<0)throw new Error('Offline bundle USTAR number exceeds browser integer safety');
  return value;
}
export function parseNormalizedUstarHeader(bytes:Uint8Array):{name:string;byteSize:number}{
  if(bytes.byteLength!==USTAR_BLOCK_BYTES)throw new Error('Offline bundle USTAR header is truncated');
  const ascii=(start:number,end:number)=>new TextDecoder('ascii',{fatal:true}).decode(bytes.subarray(start,end));
  if(ascii(257,263)!=='ustar\0'||ascii(263,265)!=='00'||bytes[156]!==0x30||bytes.subarray(345,500).some(byte=>byte!==0))
    throw new Error('Offline bundle is not a normalized USTAR file');
  const declaredChecksum=parseOctal(bytes.subarray(148,156));
  let checksum=0;
  for(let index=0;index<bytes.byteLength;index+=1)checksum+=index>=148&&index<156?0x20:bytes[index]!;
  if(checksum!==declaredChecksum)throw new Error('Offline bundle USTAR header checksum is invalid');
  if(parseOctal(bytes.subarray(100,108))!==0o644||parseOctal(bytes.subarray(108,116))!==0||parseOctal(bytes.subarray(116,124))!==0||parseOctal(bytes.subarray(136,148))!==0)
    throw new Error('Offline bundle USTAR metadata is not deterministic');
  const nameBytes=bytes.subarray(0,100);
  const zero=nameBytes.indexOf(0);
  const name=ascii(0,zero<0?100:zero);
  if(!/^[A-Za-z0-9./_-]+$/u.test(name)||nameBytes.subarray(zero<0?100:zero).some(byte=>byte!==0))throw new Error('Offline bundle USTAR entry name is invalid');
  return {name,byteSize:parseOctal(bytes.subarray(124,136))};
}
export const paddedUstarSize=(byteSize:number)=>Math.ceil(byteSize/USTAR_BLOCK_BYTES)*USTAR_BLOCK_BYTES;
export type BundleEntry={name:string;byteSize:number;offset:number;next:number};
/** The entry whose header starts at `offset`; its bytes follow the header. */
export async function readBundleEntry(file:Blob,offset:number):Promise<BundleEntry>{
  const header=parseNormalizedUstarHeader(new Uint8Array(await file.slice(offset,offset+USTAR_BLOCK_BYTES).arrayBuffer()));
  const dataOffset=offset+USTAR_BLOCK_BYTES;
  if(dataOffset+header.byteSize>file.size)throw new Error('Offline bundle entry exceeds the file');
  return {name:header.name,byteSize:header.byteSize,offset:dataOffset,next:dataOffset+paddedUstarSize(header.byteSize)};
}
/** Padding after an entry and the two zero blocks that end the archive must be zero. */
export async function assertBundlePadding(file:Blob,entry:BundleEntry):Promise<void>{
  const padding=new Uint8Array(await file.slice(entry.offset+entry.byteSize,entry.next).arrayBuffer());
  if(padding.some(byte=>byte!==0))throw new Error('Offline bundle padding is invalid');
}
export async function assertBundleTrailer(file:Blob,offset:number):Promise<void>{
  if(offset+2*USTAR_BLOCK_BYTES!==file.size||new Uint8Array(await file.slice(offset).arrayBuffer()).some(byte=>byte!==0))
    throw new Error('Offline bundle has trailing or missing bytes');
}
export type PmtilesHeader={specVersion:3;rootOffset:number;rootLength:number;tileDataOffset:number;tileDataLength:number;minimumZoom:number;maximumZoom:number};
/** The exact v3 header of an archive stored inside a bundle, checked against its entry size. */
export function parseBundlePmtilesHeader(bytes:Uint8Array,fileSize:number):PmtilesHeader{
  if(bytes.byteLength!==127||new TextDecoder('ascii').decode(bytes.subarray(0,7))!=='PMTiles'||bytes[7]!==3)throw new Error('Offline source does not have an exact PMTiles v3 header');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const integer=(offset:number)=>{const value=Number(view.getBigUint64(offset,true));if(!Number.isSafeInteger(value)||value<0)throw new Error('Offline PMTiles offset is invalid');return value;};
  const header:PmtilesHeader={specVersion:3,rootOffset:integer(8),rootLength:integer(16),tileDataOffset:integer(56),tileDataLength:integer(64),minimumZoom:bytes[100]!,maximumZoom:bytes[101]!};
  if(header.rootLength<1||header.minimumZoom>header.maximumZoom||header.maximumZoom>19||header.rootOffset+header.rootLength>fileSize||header.tileDataOffset+header.tileDataLength>fileSize)
    throw new Error('Offline PMTiles header offsets or zoom range are invalid');
  return header;
}
export type HashWorkerMessage={type:'PROGRESS'|'COMPLETE'|'ERROR';completed?:number;total?:number;sha256?:string;byteSize?:number;message?:string};
/** SHA-256 of a large file, streamed in a worker so the page stays responsive. */
export async function hashBlobSha256(blob:Blob,maximumBytes:number,onProgress?:(completed:number,total:number)=>void,
  createWorker:()=>Worker=()=>new Worker(new URL('./offline-bundle-worker.js',import.meta.url),{type:'module',name:'rockexplorer-bundle-hash'})):Promise<string>{
  const worker=createWorker();
  try{
    return await new Promise<string>((resolve,reject)=>{
      worker.onmessage=(event:MessageEvent<HashWorkerMessage>)=>{
        if(event.data.type==='PROGRESS')onProgress?.(event.data.completed??0,event.data.total??blob.size);
        else if(event.data.type==='COMPLETE'&&event.data.byteSize===blob.size&&/^[a-f0-9]{64}$/u.test(event.data.sha256??''))resolve(event.data.sha256!);
        else if(event.data.type==='ERROR')reject(new Error(event.data.message??'Offline file verification failed'));
        else reject(new Error('Offline file verifier returned an invalid result'));
      };
      worker.onerror=()=>reject(new Error('Offline file verifier failed'));
      worker.postMessage({blob,maximumBytes});
    });
  }finally{worker.terminate();}
}
