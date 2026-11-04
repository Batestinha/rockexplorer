import {describe,expect,it,vi} from 'vitest';
import {assertBundlePadding,assertBundleTrailer,hashBlobSha256,paddedUstarSize,parseBundlePmtilesHeader,parseNormalizedUstarHeader,readBundleEntry,USTAR_BLOCK_BYTES} from '../src/map/offline-bundle.js';
import {FileRangeSource,bundleArchiveFile,replaceBundleArchives} from '../src/map/pmtiles-protocol.js';
import {bundleDirectory,installedBundles,publishBundle,resumeBundleDownload,storeBundleFile} from '../src/map/offline-bundle-store.js';
import {clearOfflineImagery,mountOfflineImagery,offlineImagery,offlineMapSourceAvailable,replaceOfflineMapSources} from '../src/map/offline-sources.js';
import {createHash} from 'node:crypto';
function ustar(name:string,bytes:Uint8Array):Uint8Array{
  const header=new Uint8Array(USTAR_BLOCK_BYTES),ascii=(offset:number,text:string)=>{for(let i=0;i<text.length;i++)header[offset+i]=text.charCodeAt(i);};
  ascii(0,name);ascii(100,'0000644\0');ascii(108,'0000000\0');ascii(116,'0000000\0');ascii(124,bytes.length.toString(8).padStart(11,'0')+'\0');ascii(136,'00000000000\0');
  header[156]=0x30;ascii(257,'ustar\0');ascii(263,'00');
  let sum=0;for(let i=0;i<USTAR_BLOCK_BYTES;i++)sum+=i>=148&&i<156?0x20:header[i]!;
  ascii(148,sum.toString(8).padStart(6,'0')+'\0 ');
  const out=new Uint8Array(USTAR_BLOCK_BYTES+paddedUstarSize(bytes.length));out.set(header);out.set(bytes,USTAR_BLOCK_BYTES);return out;
}
const bundle=(entries:[string,Uint8Array][])=>{const parts=entries.map(([name,bytes])=>ustar(name,bytes));const total=parts.reduce((n,p)=>n+p.length,0)+2*USTAR_BLOCK_BYTES;
  const out=new Uint8Array(total);let offset=0;for(const part of parts){out.set(part,offset);offset+=part.length;}return new Blob([out]);};
describe('offline bundle container',()=>{
  it('reads normalized USTAR entries, their padding and the trailer',async()=>{
    const file=bundle([['manifest.json',new TextEncoder().encode('{"a":1}')],['tiles/a.pmtiles',new Uint8Array(600).fill(5)]]);
    const first=await readBundleEntry(file,0);
    expect(first).toMatchObject({name:'manifest.json',byteSize:7,offset:512,next:1024});
    await assertBundlePadding(file,first);
    const second=await readBundleEntry(file,first.next);
    expect(second).toMatchObject({name:'tiles/a.pmtiles',byteSize:600,offset:1536,next:1536+1024});
    await assertBundlePadding(file,second);
    await assertBundleTrailer(file,second.next);
    await expect(assertBundleTrailer(file,second.next-512)).rejects.toThrow('trailing or missing bytes');
    const header=new Uint8Array(await file.slice(0,512).arrayBuffer());header[0]=0x7a;
    expect(()=>parseNormalizedUstarHeader(header)).toThrow('checksum');
  });
  it('checks a PMTiles v3 header against its entry size',()=>{
    const bytes=new Uint8Array(127);new TextEncoder().encodeInto('PMTiles',bytes);bytes[7]=3;
    const view=new DataView(bytes.buffer);view.setBigUint64(8,127n,true);view.setBigUint64(16,100n,true);view.setBigUint64(56,227n,true);view.setBigUint64(64,1000n,true);bytes[100]=8;bytes[101]=14;
    expect(parseBundlePmtilesHeader(bytes,2000)).toMatchObject({rootOffset:127,rootLength:100,minimumZoom:8,maximumZoom:14});
    expect(()=>parseBundlePmtilesHeader(bytes,500)).toThrow('offsets or zoom range');
  });
  it('hashes a blob in a worker and reports progress',async()=>{
    const blob=new Blob([new Uint8Array(1000).fill(3)]);
    const expected=createHash('sha256').update(new Uint8Array(1000).fill(3)).digest('hex');
    const worker={onmessage:null as null|((event:MessageEvent)=>void),onerror:null,terminate:vi.fn(),postMessage(){queueMicrotask(()=>{this.onmessage?.({data:{type:'PROGRESS',completed:500,total:1000}} as MessageEvent);this.onmessage?.({data:{type:'COMPLETE',sha256:expected,byteSize:1000}} as MessageEvent);});}};
    const progress=vi.fn();
    await expect(hashBlobSha256(blob,2000,progress,()=>worker as unknown as Worker)).resolves.toBe(expected);
    expect(progress).toHaveBeenCalledWith(500,1000);expect(worker.terminate).toHaveBeenCalled();
  });
});
describe('bundle archives in the map protocol',()=>{
  it('reads ranges of a PMTiles archive stored inside a file and swaps bundle archives as a set',async()=>{
    const file=new Blob([new Uint8Array(100).map((_,i)=>i)]);
    const source=new FileRangeSource('bundle://a',file,10,50);
    expect(new Uint8Array((await source.getBytes(5,4)).data)).toEqual(new Uint8Array([15,16,17,18]));
    await expect(source.getBytes(48,4)).rejects.toThrow('invalid byte range');
    const archive=bundleArchiveFile('bundle://a',file,10,50);
    expect(archive.source.getKey()).toBe('bundle://a');
    replaceBundleArchives([{url:'bundle://a',sourceVersion:'v1',archive}]);
    replaceBundleArchives([]);
  });
});
describe('offline sources registry',()=>{
  it('answers only once a bundle is mounted and keeps one imagery binding',()=>{
    expect(offlineMapSourceAvailable('x','1')).toBeUndefined();
    replaceOfflineMapSources([{sourceId:'x',sourceVersion:'1'}]);
    expect(offlineMapSourceAvailable('x','1')).toBe(true);expect(offlineMapSourceAvailable('x','2')).toBe(false);
    mountOfflineImagery('img','1',{url:'u',minimumZoom:8,maximumZoom:14});
    expect(offlineImagery('img','1')?.maximumZoom).toBe(14);clearOfflineImagery();expect(offlineImagery('img','1')).toBeUndefined();
  });
});
class MemoryFile{bytes=new Uint8Array(0);async getFile(){return new File([this.bytes.slice()],'part');}
  async createWritable(options?:{keepExistingData?:boolean}){let draft=options?.keepExistingData?this.bytes.slice():new Uint8Array(0),position=0;
    return {seek:async(offset:number)=>{position=offset;},write:async(value:Uint8Array|Blob|string)=>{
      const bytes=value instanceof Blob?new Uint8Array(await value.arrayBuffer()):typeof value==='string'?new TextEncoder().encode(value):value;
      const next=new Uint8Array(Math.max(draft.length,position+bytes.length));next.set(draft);next.set(bytes,position);draft=next;position+=bytes.length;},
      close:async()=>{this.bytes=draft;},abort:async()=>undefined};}}
class MemoryDirectory{files=new Map<string,MemoryFile>();
  async getFileHandle(name:string,options?:{create?:boolean}){let handle=this.files.get(name);if(!handle&&options?.create){handle=new MemoryFile();this.files.set(name,handle);}if(!handle)throw new DOMException('missing','NotFoundError');return handle;}
  async removeEntry(name:string){this.files.delete(name);}
  async *entries():AsyncGenerator<[string,{kind:'file';getFile():Promise<File>}]>{for(const [name,handle] of this.files)yield [name,{kind:'file',getFile:()=>handle.getFile()}];}
  async getDirectoryHandle(){return this;}}
describe('offline bundle store',()=>{
  it('resumes a range download into the part file, stores chosen files and publishes markers',async()=>{
    const directory=new MemoryDirectory();
    vi.stubGlobal('navigator',{storage:{getDirectory:async()=>directory,estimate:async()=>({quota:1_000_000,usage:0})}});
    const root=await bundleDirectory('packs');
    (await root.getFileHandle('a.part',{create:true}) as unknown as MemoryFile).bytes=new Uint8Array([1,2,3]);
    const ranges:string[]=[];
    const file=await resumeBundleDownload(root,'a.part',8,async({offset,end})=>{ranges.push(`${offset}-${end}`);
      return new Response(new Uint8Array([4,5,6,7,8]),{status:206,headers:{'content-range':`bytes ${offset}-${end}/8`}});});
    expect(ranges).toEqual(['3-7']);expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([1,2,3,4,5,6,7,8]));
    await expect(resumeBundleDownload(root,'b.part',4,async()=>new Response('x',{status:200}))).rejects.toThrow('resumable range');
    await storeBundleFile(root,'c.part',new Blob([new Uint8Array([9,9])]));
    expect((await root.getFileHandle('c.part') as unknown as MemoryFile).bytes).toEqual(new Uint8Array([9,9]));
    await publishBundle(root,'a.json',{id:'a',installedAt:'2026-11-04T00:00:00Z'});await publishBundle(root,'z.json',{id:'z',installedAt:'2026-11-05T00:00:00Z'});
    const accept=(name:string,value:unknown):value is {id:string;installedAt:string}=>name.endsWith('.json')&&typeof value==='object'&&value!==null&&'id' in value;
    expect((await installedBundles(root,accept)).map(b=>b.id)).toEqual(['z','a']);
    vi.unstubAllGlobals();
  });
});
