import {OfflineLnegRegionSchema,OfflineGeologyBindingSchema,canonicalJson,offlineLnegAssets,type OfflineLnegRegion,MapLayerQuerySchema} from '@topomare/geography-contracts';
import {mapDigest,loadGeographicSnapshot} from '@topomare/geography-map-delivery';
import type {DatabasePool} from './database.js';
import {PublishedGeologyService} from './published-geology-service.js';
import {LnegLocationService} from './lneg-location-service.js';
import {MapLayerService} from './map-layer-service.js';
export async function freezeOfflineLneg(db:Pick<DatabasePool,'query'>,bounds:OfflineLnegRegion['bounds']){
  const service=new LnegLocationService(db),geology=new PublishedGeologyService(db);
  try{return await geology.read(async(snapshot,release)=>{
  const coverage=await Promise.all(([50000,200000,1000000] as const).map(scale=>snapshot.forBounds(bounds,scale)));
  const features=coverage.flatMap(value=>value.features.map(f=>({unit:f.unit,geometry:f.geometry})));
  const summaries=[];
  for(let page=1;page<=4;page++){
    const response=await service.legends({...bounds,page});summaries.push(...response.maps);
    if(summaries.length>=response.total)break;
  }
  if(summaries.length>64)throw Error('Choose a smaller extent with at most 64 local geology maps');
  const maps=[];
  for(const summary of summaries){const response=await service.map(summary.id,summary.revision);
    if(!response.map.rights.offlineAllowed)throw Error(`${summary.title} cannot be included in an offline bundle`);
    maps.push(response.map);
  }
  const packet=OfflineLnegRegionSchema.parse({schemaVersion:2,contract:'topomare.rockdev.offline-geology.v2',
    revision:release.revision,releaseId:release.packet.id,manifestSha256:release.packet.manifestSha256,bounds,
    observedAt:coverage[0]!.observedAt,features,maps});
  const contextBytes=Buffer.byteLength(canonicalJson(packet));
  if(contextBytes>32*1024**2)throw Error('Choose a smaller extent to retain complete OGC geology boundaries');
  const binding=OfflineGeologyBindingSchema.parse({revision:packet.revision,releaseId:packet.releaseId,
    manifestSha256:packet.manifestSha256,contextSha256:mapDigest(packet),contextBytes,assets:offlineLnegAssets(packet)});
  return {packet,binding};
  });}finally{geology.close();}
}

export async function freezeGeographicPack(pool:DatabasePool,raw:unknown,withImagery:boolean,imageryRevision:string){
  const query=MapLayerQuerySchema.parse(raw),client=await pool.connect();
  try{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query('SET LOCAL statement_timeout=20000');
    const layers=new MapLayerService(client);
    try{const result={geology:await freezeOfflineLneg(client,query),search:await loadGeographicSnapshot(client),layers:await layers.catalog(query),imagery:await layers.freezeImagery(query,imageryRevision,withImagery)};
      await client.query('COMMIT');return result;
    }finally{layers.geology.close();}
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
