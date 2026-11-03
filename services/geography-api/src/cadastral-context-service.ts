import {DatabaseSync} from 'node:sqlite';
import {gunzipSync} from 'node:zlib';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {z} from 'zod';
import {CADASTRAL_SOURCE,CoordinateContextRequestSchema,CadastralContextSchema,CadastralReleaseSchema,
  RockdevGeoJsonAreaSchema,geologyContains,type CadastralRelease} from '@topomare/geography-contracts';
import type {DatabasePool} from './database.js';
import {DiscoveryArtifactStore} from './discovery-artifact-store.js';
import {discoveryUuid} from './discovery-support.js';
import {MemoryBoundedCache} from './memory-bounded-cache.js';

/** Parcel outlines come from the same immutable download as point lookups, so the map follows its refresh. */
export const CADASTRAL_OVERLAY_ID=discoveryUuid('rockdev:cadastral-overlay:1');
export const CADASTRAL_MINIMUM_ZOOM=13;
const CADASTRAL_TILE_SQL=`WITH box AS(SELECT ST_TileEnvelope($2,$3,$4) g),
  input AS(SELECT ST_Boundary(ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(r.geometry),4326),3857)) g FROM json_to_recordset($1::json) r(geometry text)),
  tile AS(SELECT ''::text category,''::text "rockTypeIds",false mixed,'boundary' kind,ST_AsMVTGeom(input.g,box.g,4096,16,true) geom FROM input,box)
  SELECT coalesce(ST_AsMVT(tile,'objects',4096,'geom'),'') bytes FROM tile WHERE geom IS NOT NULL`;
const tileBounds=(z:number,x:number,y:number)=>{const n=2**z,lat=(row:number)=>Math.atan(Math.sinh(Math.PI*(1-2*row/n)))*180/Math.PI;return {west:x/n*360-180,east:(x+1)/n*360-180,south:lat(y+1),north:lat(y)};};

/** Only immutable local data is consulted. No network dependency or fallback. */
export class CadastralContextService {
  private verified=new Map<string,Promise<string>>();
  constructor(private pool:DatabasePool,private store=new DiscoveryArtifactStore(),private now=()=>new Date()){}
  private async path(shard:CadastralRelease['shards'][number]){
    const key=shard.artifact.sha256+':'+shard.artifact.byteSize;
    let pending=this.verified.get(key);
    if(!pending){
      pending=this.store.verify(shard.artifact).catch(error=>{this.verified.delete(key);throw error;});
      this.verified.set(key,pending);
      while(this.verified.size>64)this.verified.delete(this.verified.keys().next().value!);
    }
    await pending;
    // Retain the inexpensive immutable path/size check on every use.
    return this.store.path(shard.artifact);
  }
  private tiles=new MemoryBoundedCache<Buffer>(64*1024**2,4096,30*60_000);
  private tileStore:string|undefined;
  /** Parcel tiles change only with a new download, so they are kept on disk across restarts. Checking the
   * large download files ahead of time spares the first viewer from waiting on it. */
  async prepare(root:string){
    this.tileStore=root;await mkdir(root,{recursive:true});
    const row=await this.active();if(row)for(const shard of row.release.shards as CadastralRelease['shards'])await this.path(shard);
  }
  private keepTile(file:string|undefined,tile:Buffer){if(!file)return;const partial=`${file}.${process.pid}.tmp`;void writeFile(partial,tile).then(()=>rename(partial,file)).catch(()=>undefined);}
  private async active(){
    const row=(await this.pool.query(`SELECT r.id,r.manifest,s.state,s.failure,s.next_refresh_at FROM rockexplorer.land_data_sources s
      JOIN rockexplorer.land_data_releases r ON r.id=s.active_release_id WHERE s.key='dgt-cadastro' AND s.enabled`)).rows[0];
    return row?{...row,release:CadastralReleaseSchema.parse(row.manifest)}:undefined;
  }
  /** The map layer for the active download: the same stale rule as coordinate lookups. */
  async overlayLayer(){
    const row=await this.active();if(!row)return undefined;
    const stale=row.state==='FAILED'||Boolean(row.failure)||!row.next_refresh_at||new Date(row.next_refresh_at)<=this.now();
    return {id:CADASTRAL_OVERLAY_ID,key:'land.cadastre',title:'Registos cadastrais',group:'PLANNING' as const,color:'#ffb703',snapshotId:row.id as string,
      status:stale?'STALE' as const:'READY' as const,failure:row.failure??null,selectable:false,sourceUrl:CADASTRAL_SOURCE.url,metadataUrl:CADASTRAL_SOURCE.metadataUrl,
      attribution:CADASTRAL_SOURCE.title,license:'Source attribution and source-specific reuse terms apply.',acquiredAt:row.release.acquiredAt,sourceDate:null,
      featureCount:row.release.shards.reduce((sum:number,shard:{featureCount:number})=>sum+shard.featureCount,0),
      tiles:`/v2/rockdev/overlays/${CADASTRAL_OVERLAY_ID}/${row.id}/tiles/{z}/{x}/{y}.mvt`,displayReleaseId:row.id as string,sourceBindings:[],geologyRevision:null};
  }
  async overlayTile(raw:unknown):Promise<Buffer>{
    const p=z.object({sourceId:z.string().uuid(),releaseId:z.string().uuid(),z:z.coerce.number().int().min(0).max(22),x:z.coerce.number().int().nonnegative(),y:z.coerce.number().int().nonnegative()}).strict().parse(raw);
    if(p.z<CADASTRAL_MINIMUM_ZOOM)return Buffer.alloc(0);
    const key=`${p.releaseId}:${p.z}/${p.x}/${p.y}`,hit=this.tiles.get(key);if(hit)return hit;
    const file=this.tileStore?join(this.tileStore,`${p.releaseId}-${p.z}-${p.x}-${p.y}.mvt`):undefined;
    const saved=file?await readFile(file).catch(()=>undefined):undefined;
    if(saved){this.tiles.set(key,saved,saved.length+128);return saved;}
    const pending=this.pendingTiles.get(key);if(pending)return pending;
    const work=this.buildTile(p,key,file).finally(()=>this.pendingTiles.delete(key));this.pendingTiles.set(key,work);return work;
  }
  private pendingTiles=new Map<string,Promise<Buffer>>();
  private async buildTile(p:{releaseId:string;z:number;x:number;y:number},key:string,file:string|undefined):Promise<Buffer>{
    const row=await this.active();if(!row||row.id!==p.releaseId)return Buffer.alloc(0);
    const b=tileBounds(p.z,p.x,p.y),features:string[]=[],seen=new Set<number>();let bytes=0;
    for(const shard of row.release.shards as CadastralRelease['shards']){
      const s=shard.bounds;if(b.east<s[0]||b.west>s[2]||b.north<s[1]||b.south>s[3])continue;
      const db=new DatabaseSync(await this.path(shard),{readOnly:true});
      try{
        db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-2048');
        for(const part of db.prepare(`SELECT p.id,p.geometry FROM part_bounds i JOIN parts p ON p.id=i.id WHERE i.west<=? AND i.east>=? AND i.south<=? AND i.north>=? ORDER BY p.id LIMIT 8001`).iterate(b.east,b.west,b.north,b.south)){
          if(seen.size>=8000)return Buffer.alloc(0);seen.add(Number(part.id));
          const packet=gunzipSync(part.geometry as Uint8Array,{maxOutputLength:1024**2}).toString('utf8');bytes+=packet.length;
          if(bytes>16*1024**2)return Buffer.alloc(0);features.push(`{"geometry":${packet}}`);
        }
      }finally{db.close();}
    }
    const tile=features.length?Buffer.from((await this.pool.query<{bytes:Buffer}>(CADASTRAL_TILE_SQL,[`[${features.join(',')}]`,p.z,p.x,p.y])).rows[0]?.bytes??Buffer.alloc(0)):Buffer.alloc(0);
    this.tiles.set(key,tile,tile.length+128);this.keepTile(file,tile);return tile;
  }
  async context(raw:unknown,signal:AbortSignal){
    const {coordinate}=CoordinateContextRequestSchema.parse(raw),[x,y]=coordinate;
    let observedAt=this.now().toISOString();
    const common={schemaVersion:1 as const,sourceUrl:CADASTRAL_SOURCE.url,viewerUrl:CADASTRAL_SOURCE.metadataUrl};
    try{
      signal.throwIfAborted();
      const row=(await this.pool.query(`SELECT r.manifest,s.state,s.failure,s.next_refresh_at FROM rockexplorer.land_data_sources s
        JOIN rockexplorer.land_data_releases r ON r.id=s.active_release_id WHERE s.key='dgt-cadastro' AND s.enabled`)).rows[0];
      if(!row)throw Error('No complete cadastral snapshot has been downloaded.');
      const release=CadastralReleaseSchema.parse(row.manifest);observedAt=release.acquiredAt;
      const parcels=new Map<string,{reference:string;properties:Record<string,unknown>}>();let parts=0,bytes=0;
      for(const shard of release.shards){
        const b=shard.bounds;if(x<b[0]||x>b[2]||y<b[1]||y>b[3])continue;
        signal.throwIfAborted();const db=new DatabaseSync(await this.path(shard),{readOnly:true});
        try{
          db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-2048');
          const meta=db.prepare('SELECT value FROM metadata WHERE key=?');
          for(const [key,value] of Object.entries({source_complete:true,id:release.id,source_key:release.sourceKey,
            inventory_sha256:release.inventorySha256,compiler_sha256:release.compilerSha256,feature_count:shard.featureCount,part_count:shard.partCount}))
            if(JSON.parse(String(meta.get(key)?.value))!==value)throw Error('Cadastral shard identity changed');
          const properties=db.prepare('SELECT properties FROM features WHERE feature_id=?');
          const rows=db.prepare(`SELECT p.feature_id,p.geometry FROM part_bounds b JOIN parts p ON p.id=b.id
            WHERE b.west<=? AND b.east>=? AND b.south<=? AND b.north>=? ORDER BY p.id LIMIT ?`).iterate(x,x,y,y,1025-parts);
          for(const r of rows){
            signal.throwIfAborted();if(++parts>1024)throw Error('Cadastral lookup exceeds its spatial bound');
            const packet=gunzipSync(r.geometry as Uint8Array,{maxOutputLength:1024**2});bytes+=packet.length;
            if(bytes>16*1024**2)throw Error('Cadastral lookup exceeds its geometry bound');
            if(!geologyContains(coordinate,RockdevGeoJsonAreaSchema.parse(JSON.parse(packet.toString('utf8')))))continue;
            const reference=String(r.feature_id),value=String(properties.get(reference)?.properties);bytes+=Buffer.byteLength(value);
            if(bytes>16*1024**2||Buffer.byteLength(value)>128*1024)throw Error('Cadastral attributes exceed bound');
            const previous=parcels.get(reference),parsed=z.record(z.unknown()).parse(JSON.parse(value));
            if(previous&&JSON.stringify(previous.properties)!==JSON.stringify(parsed))throw Error('Cadastral duplicate references disagree');
            parcels.set(reference,{reference,properties:parsed});if(parcels.size>100)throw Error('Too many overlapping cadastral records');
          }
        }finally{db.close();}
      }
      const stale=row.state==='FAILED'||Boolean(row.failure)||!row.next_refresh_at||new Date(row.next_refresh_at)<=this.now();
      return CadastralContextSchema.parse({...common,observedAt,status:stale?'STALE':parcels.size?'READY':'NO_MATCH',
        message:stale?'Previous complete cadastral download; refresh overdue or failed.':null,parcels:[...parcels.values()]});
    }catch(error){
      signal.throwIfAborted();
      return CadastralContextSchema.parse({...common,observedAt,status:'UNAVAILABLE',
        message:'No usable complete local cadastral snapshot is available. Retry after acquisition.',parcels:[]});
    }
  }
}
