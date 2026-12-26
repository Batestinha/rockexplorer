import {createHash} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {z} from 'zod';
import {ApproachCoordinateSchema,ApproachNetworkManifestSchema,RockdevGeoJsonAreaSchema,areaContains,
  canonicalJson,type RockdevGeoJsonArea} from '@topomare/geography-contracts';
import {readPinnedApproachShard} from '@topomare/geography-map-delivery';
import {ProjectionError} from './errors.js';
import {NavigationService} from './navigation-service.js';

const sha=z.string().regex(/^[a-f0-9]{64}$/u);
const Descriptor=z.object({
  version:z.literal(1),territory:RockdevGeoJsonAreaSchema,sourceSha256:sha,
  manifestSha256:sha,graphSha256:sha,releaseId:z.string().regex(/^osm-pedestrian-[a-f0-9]{24}-v2$/u),
}).strict();
const digest=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
async function pinned(path:string,hash:string){
  const info=await stat(path);
  if(!info.isFile()||info.size>8*1024**2)throw Error('Regional walking descriptor exceeds limit');
  const bytes=await readFile(path);
  if(digest(bytes)!==hash)throw Error('Regional walking digest mismatch');
  return JSON.parse(bytes.toString('utf8')) as unknown;
}

/** One additional immutable region for climbing evidence. Regionless operations
 * retain the current national release. A cross-region walk has no single proof. */
export function regionalRequest(territory:RockdevGeoJsonArea,points:unknown):boolean{
  if(points===undefined)return false;
  const vertices=z.array(ApproachCoordinateSchema).max(2048).parse(points);
  if(!vertices.length)return false;
  const inside=vertices.map(p=>areaContains(territory,p));
  if(inside.some(Boolean)&&!inside.every(Boolean))throw new ProjectionError('mixed_walking_regions',422);
  return inside[0]!;
}

export async function loadWalkingRegion(root:string,descriptorSha:string,origin:string){
  const endpoint=new URL(origin);
  if(!['http:','https:'].includes(endpoint.protocol)||endpoint.username||endpoint.password||
     endpoint.pathname!=='/'||endpoint.search||endpoint.hash)throw Error('Invalid regional navigation origin');
  const d=Descriptor.parse(await pinned(join(root,'region.json'),sha.parse(descriptorSha)));
  const manifest=ApproachNetworkManifestSchema.parse(await pinned(
    join(root,'approach-network',d.releaseId,'manifest.json'),d.manifestSha256));
  if(manifest.releaseId!==d.releaseId||manifest.source.sha256!==d.sourceSha256||
    digest(canonicalJson(manifest))!==d.manifestSha256||
    d.releaseId!=='osm-pedestrian-'+d.sourceSha256.slice(0,24)+'-v2'||
    manifest.shards.some(s=>!s.path.startsWith('approach-network/'+d.releaseId+'/')))
    throw Error('Regional walking source mismatch');
  const navigation=new NavigationService(endpoint.origin,fetch,d.territory);
  return {
    applies:(points:unknown)=>regionalRequest(d.territory,points),
    binding:{releaseId:d.releaseId,manifestSha256:d.manifestSha256},
    manifest:{manifest,sha256:d.manifestSha256},
    shard:(id:unknown)=>readPinnedApproachShard(root,manifest,z.string().min(1).max(240).parse(id)),
    navigation,graphSha256:d.graphSha256,
  };
}
export type WalkingRegion=Awaited<ReturnType<typeof loadWalkingRegion>>;
