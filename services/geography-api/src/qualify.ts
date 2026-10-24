import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {privateFile} from './private-file.js';
const origin=process.env.ROCKEXPLORER_QUALIFY_ORIGIN??'https://rockexplorer:8443',token=(await privateFile(process.env.ROCKEXPLORER_QUALIFY_TOKEN_FILE,4096)).trim();
const checks:string[]=[];
async function request(path:string,body?:unknown,headers:Record<string,string>={}){
 const response=await fetch(new URL(path,origin),{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+token,...(body===undefined?{}:{'content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(90000)});
 assert.ok(response.ok,path+' returned '+response.status);return response;
}
const json=async(path:string,body?:unknown)=>{const value=await(await request(path,body)).json();checks.push(path);return value as any;};
const palette=await json('/v1/map-appearance');assert.ok(palette.containerColors?.REGION);
const catalog=await json('/v1/catalog');assert.ok(catalog.sources.length);
const manifest=await json('/v2/manifest');assert.ok(manifest.sources.length);
await json('/v1/geography');await json('/v1/tools/capabilities');
const search=await json('/v1/tools/search?q=Lisboa&limit=5');assert.ok(search.entries.length>0);
const archive=catalog.sources.find((s:any)=>s.archiveSha256&&s.archiveByteSize>128);assert.ok(archive);
const range=await request('/v1/assets/'+archive.archiveSha256,undefined,{range:'bytes=0-126'});assert.equal(range.status,206);assert.equal((await range.arrayBuffer()).byteLength,127);checks.push('retained archive range');
const current=await json('/v1/rpc/network.current',{args:[]});assert.ok(current?.releaseId);
const network=await json('/v1/rpc/network.manifest',{args:[current.releaseId]});assert.equal(network.sha256,current.manifestSha256);
const descriptor=network.manifest.shards[0];assert.ok(descriptor);
const shard=Buffer.from(await(await request('/v1/rpc/network.shard',{args:[current.releaseId,descriptor.shardId]})).arrayBuffer());assert.equal(shard.length,descriptor.byteSize);assert.equal(createHash('sha256').update(shard).digest('hex'),descriptor.sha256);checks.push('retained approach shard');
for(const [origin,destination] of [[[-9.1011,38.4438],[-9.084,38.4486]],[[-16.9085,32.6486],[-16.9042,32.6501]],[[-25.6689,37.7394],[-25.6646,37.7418]]]){
 const route=await json('/v1/tools/route',{origin,destination,mode:'walking',language:'en-US'});assert.ok(route);
}
const denied=await fetch(new URL('/v1/catalog',origin),{signal:AbortSignal.timeout(10000)});assert.equal(denied.status,401);checks.push('unauthenticated denied');
console.info(JSON.stringify({qualified:true,checks,palette:palette.containerColors,catalog:catalog.catalogVersion}));
