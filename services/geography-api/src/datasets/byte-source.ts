// Bounded random access to a dataset's bytes. Inspectors read headers and small samples through this, never a whole
// file, so looking at a 40 GB point cloud costs the same as looking at a small one.
import {constants} from 'node:fs';
import {open} from 'node:fs/promises';

export interface ByteSource{
  readonly name:string;
  readonly size:number;
  /** Bytes from offset, at most length; shorter only at the end of the source. */
  read(offset:number,length:number):Promise<Uint8Array>;
}
export class InspectionError extends Error{
  constructor(readonly code:'not_this_format'|'truncated'|'unsupported'|'too_large'|'invalid',message:string){super(message);}
}
const MOST=64*1024*1024;
export function bufferSource(name:string,bytes:Uint8Array):ByteSource{
  return {name,size:bytes.byteLength,read:async(offset,length)=>bytes.subarray(Math.min(offset,bytes.byteLength),Math.min(offset+length,bytes.byteLength))};
}
/**
 * A file on disk. The caller closes it. A link is refused rather than followed: the service hands over the real path
 * of a file it has confined, so a link in its place means the file was swapped afterwards.
 */
export async function fileSource(path:string,name:string):Promise<ByteSource&{close():Promise<void>}>{
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW),stat=await handle.stat(),size=stat.size;
  if(!stat.isFile()){await handle.close();throw new InspectionError('invalid',`${name} is not a file`);}
  return {name,size,close:()=>handle.close(),
    async read(offset,length){
      if(length>MOST)throw new InspectionError('too_large','A single read is limited to 64 MB');
      const wanted=Math.max(0,Math.min(length,size-offset)),buffer=Buffer.allocUnsafe(wanted);
      let done=0;
      while(done<wanted){const {bytesRead}=await handle.read(buffer,done,wanted-done,offset+done);if(!bytesRead)break;done+=bytesRead;}
      return buffer.subarray(0,done);
    }};
}
export async function readExactly(source:ByteSource,offset:number,length:number){
  const bytes=await source.read(offset,length);
  if(bytes.byteLength!==length)throw new InspectionError('truncated',`${source.name} ends before byte ${offset+length}`);
  return bytes;
}
/** The whole of a text source, refused above the limit rather than read part-way. */
export async function readText(source:ByteSource,limit=MOST){
  if(source.size>limit)throw new InspectionError('too_large',`${source.name} is larger than ${Math.round(limit/1024/1024)} MB; use a binary format for a dataset this size`);
  const bytes=await source.read(0,source.size);
  // A byte-order mark is not content.
  const start=bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf?3:0;
  return new TextDecoder('utf-8').decode(bytes.subarray(start));
}
export const view=(bytes:Uint8Array)=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
export const ascii=(bytes:Uint8Array)=>{let end=bytes.indexOf(0);if(end<0)end=bytes.length;return new TextDecoder('latin1').decode(bytes.subarray(0,end)).trim();};
