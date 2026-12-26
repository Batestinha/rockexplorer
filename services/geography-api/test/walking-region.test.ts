import {describe,it,expect} from 'vitest';
import {regionalRequest,loadWalkingRegion} from '../src/walking-region.js';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {canonicalJson,type RockdevGeoJsonArea} from '@topomare/geography-contracts';
const territory:RockdevGeoJsonArea={type:'Polygon',coordinates:[[[-2,40],[0,40],[0,42],[-2,42],[-2,40]]]};
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
describe('regional climbing evidence',()=>{
  it('keeps national requests stable and refuses a split selection',()=>{
    expect(regionalRequest(territory,undefined)).toBe(false);
    expect(regionalRequest(territory,[])).toBe(false);
    expect(regionalRequest(territory,[[-9,38]])).toBe(false);
    expect(regionalRequest(territory,[[-1.40,40.38],[-1.41,40.38]])).toBe(true);
    expect(()=>regionalRequest(territory,[[-9,38],[-1.41,40.38]])).toThrow('mixed_walking_regions');
    expect(()=>regionalRequest(territory,[[360,38]])).toThrow();
  });
  it('requires the regional manifest, release and declared OSM source to agree',async()=>{
    const root=await mkdtemp(join(tmpdir(),'aragon-test-'));
    try{
      const sourceSha256='b'.repeat(64),releaseId='osm-pedestrian-'+sourceSha256.slice(0,24)+'-v2';
      const dir=join(root,'approach-network',releaseId);
      await mkdir(dir,{recursive:true});
      const time='2026-01-01T00:00:00Z',data=canonicalJson({schemaVersion:1,contract:'topomare.rockdev.approach-network.v1',
        releaseId,createdAt:time,source:{kind:'OSM_HIGHWAY',snapshot:time,sha256:sourceSha256,license:'ODbL-1.0',attribution:'OSM'},
        shards:[{shardId:'cell',bounds:[-2,40,0,42],sha256:hash('tile'),byteSize:4,path:'approach-network/'+releaseId+'/cell.json'}]});
      await writeFile(join(dir,'manifest.json'),data);
      const descriptor=JSON.stringify({territory,sourceSha256,releaseId,version:1,manifestSha256:hash(data),graphSha256:hash('graph')});
      await writeFile(join(root,'region.json'),descriptor);
      const load=()=>loadWalkingRegion(root,hash(descriptor),'http://private:8002');
      expect((await load()).binding.releaseId).toBe(releaseId);
      await expect(loadWalkingRegion(root,'a'.repeat(64),'http://private:8002')).rejects.toThrow('digest mismatch');
      await writeFile(join(dir,'manifest.json'),data+' ');
      await expect(load()).rejects.toThrow('digest mismatch');
    }finally{await rm(root,{force:true,recursive:true});}
  });
});
