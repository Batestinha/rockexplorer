import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe,expect,it} from 'vitest';
import {buildApproachNetworkArtifacts} from '../approach-network-artifacts.js';

describe('regional original-node export',()=>{
  it.each([.05,.0625,.09,.25])('bounds the edge tiles of a %s degree region',async span=>{
    const dir=await mkdtemp(join(tmpdir(),'approach-region-'));
    try{
      // The final node of a complete way lies outside the extract. Keep its identity at
      // the seam, but never let it give the release a bigger geographic footprint.
      const bounds=[0,0,span,span],fileName='0_0.geojsonseq';
      const raw=JSON.stringify({type:'Feature',properties:{'@id':'way/1','@nodes':['1','2'],highway:'path'},
        geometry:{type:'LineString',coordinates:[[.01,.01],[.32,.01]]}})+'\n';
      const sha256=createHash('sha256').update(raw).digest('hex');
      await writeFile(join(dir,fileName),raw);
      await writeFile(join(dir,'receipt.json'),JSON.stringify({schemaVersion:2,containsOriginalNodes:true,
        inputSha256:sha256,sourceSnapshot:'2026-01-01T00:00:00Z',shards:[{fileName,bounds,sha256,byteSize:Buffer.byteLength(raw)}]}));
      const {manifest}=await buildApproachNetworkArtifacts({sourceRoot:dir,mapStoreRoot:dir,expectedSourceSha256:sha256});
      expect(manifest.shards).toHaveLength(Math.ceil(span/.0625));
      expect(Math.max(...manifest.shards.map(s=>s.bounds[2]))).toBe(span);
      for(const s of manifest.shards){
        expect(s.bounds[3]).toBeLessThanOrEqual(span);
        const shard=JSON.parse(await readFile(join(dir,s.path),'utf8'));
        expect(shard.edges.map((e:{nodeIds:string[]})=>e.nodeIds)).toEqual([['1','2']]);
      }
    }finally{await rm(dir,{recursive:true});}
  });
});
