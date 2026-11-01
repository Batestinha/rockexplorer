import {createHash} from 'node:crypto';
import {z} from 'zod';
import {ApproachNetworkManifestSchema,canonicalJson} from '@topomare/geography-contracts';
import {readPinnedApproachShard} from '@topomare/geography-map-delivery';
import type {DatabasePool} from './database.js';
import {ProjectionError} from './errors.js';
export class GeographicApproachNetwork{
 constructor(private readonly pool:DatabasePool,private readonly root:string){}
 async current(){const row=(await this.pool.query(`SELECT r.release_id,r.manifest_sha256 FROM rockexplorer.navigation_runtime_state s JOIN rockexplorer.approach_network_releases r ON r.release_id=s.network_release_id WHERE s.singleton`)).rows[0];return row?{releaseId:row.release_id,manifestSha256:row.manifest_sha256}:null;}
 async manifest(id:unknown){const releaseId=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,239}$/u).parse(id),row=(await this.pool.query('SELECT manifest,manifest_sha256 FROM rockexplorer.approach_network_releases WHERE release_id=$1',[releaseId])).rows[0];if(!row)throw new ProjectionError('network_release_unavailable',404);const manifest=ApproachNetworkManifestSchema.parse(row.manifest);if(manifest.releaseId!==releaseId||createHash('sha256').update(canonicalJson(manifest)).digest('hex')!==row.manifest_sha256)throw Error('Network release integrity');return {manifest,sha256:row.manifest_sha256 as string};}
 async shard(releaseId:unknown,shardId:unknown){const {manifest}=await this.manifest(releaseId);return readPinnedApproachShard(this.root,manifest,z.string().min(1).max(240).parse(shardId));}
}
