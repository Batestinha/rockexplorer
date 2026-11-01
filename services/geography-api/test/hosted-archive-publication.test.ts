import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {verifyHostedArchives} from '../src/publication-import.js';
import type {DatabasePool} from '../src/database.js';
const bytes=Buffer.from('frozen imagery overview'),sha256=createHash('sha256').update(bytes).digest('hex');
const archive={archiveUrl:'https://example.org/maps/overview.pmtiles',archiveSha256:sha256,archiveByteSize:bytes.length,minimumZoom:0,maximumZoom:13,coverage:{type:'Polygon' as const,coordinates:[[[-9,38],[-8,38],[-8,39],[-9,38]]]}};
let root:string;
beforeEach(async()=>{root=await mkdtemp(join(tmpdir(),'hosted-archive-publication-'));console.info(JSON.stringify({testDirectoryCreated:root}));});
afterEach(async()=>{await rm(root,{recursive:true,force:true});});
function database(rows:unknown[]=[]){return {query:vi.fn(async()=>({rows}))} as unknown as DatabasePool;}
it('rejects coverage archives omitted from both the packet and retained inventory',async()=>{
  await expect(verifyHostedArchives(database(),[archive],[],root)).rejects.toThrow(/missing.*inventory/);
});
it('binds newly declared coverage archives to their exact checksum and size',async()=>{
  const artifact={kind:'ARCHIVE' as const,key:'overview.pmtiles',sha256,byteSize:bytes.length};
  await expect(verifyHostedArchives(database(),[archive],[artifact],root)).resolves.toBeUndefined();
  await expect(verifyHostedArchives(database(),[archive],[{...artifact,sha256:'a'.repeat(64)}],root)).rejects.toThrow(/inventory/);
  await expect(verifyHostedArchives(database(),[archive],[{...artifact,byteSize:1}],root)).rejects.toThrow(/inventory/);
});
it('checks retained bytes before allowing a configuration to reuse an archive',async()=>{
  const pool=database([{sha256,byte_size:String(bytes.length)}]);
  await expect(verifyHostedArchives(pool,[archive],[],root)).rejects.toThrow();
  await writeFile(join(root,'overview.pmtiles'),bytes);
  await expect(verifyHostedArchives(pool,[archive,archive],[],root)).resolves.toBeUndefined();
  await writeFile(join(root,'overview.pmtiles'),Buffer.alloc(bytes.length));
  await expect(verifyHostedArchives(pool,[archive],[],root)).rejects.toThrow(/checksum/);
});
it('rejects two coverage entries that disagree about the same archive',async()=>{
  await expect(verifyHostedArchives(database(),[archive,{...archive,archiveSha256:'b'.repeat(64)}],[{kind:'ARCHIVE',key:'overview.pmtiles',sha256,byteSize:bytes.length}],root)).rejects.toThrow(/identity/);
});
