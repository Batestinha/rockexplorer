import {createHash} from 'node:crypto';
import {RockdevNationalMapCatalogSchema,type RockdevNationalMapCatalog} from '@topomare/geography-contracts';
import type {Configuration} from './configuration.js';
import {WORLD_MAP_AREA} from './geography-service.js';

/** Publish the same geographic basemap to archive and XYZ consumers. The
 * regional Protomaps licence is shared by the configured Protomaps datasets;
 * retain its review evidence and never expand its granted offline rights. */
export function archiveMapCatalog(config:Configuration):RockdevNationalMapCatalog{
  const national=config.national;
  if(!config.geography.maps.length)return national;
  const reference=national.sources.find(s=>s.role==='VECTOR_BASEMAP'&&'vectorSchema' in s&&s.vectorSchema==='PROTOMAPS'&&!('outdoorContract' in s));
  if(!reference||!('archiveUrl' in reference))throw Error('protomaps_catalog_licence_missing');
  const sources=config.geography.maps.map(source=>({
    ...reference,sourceId:source.id,sourceVersion:source.sha256,title:source.title,
    archiveUrl:new URL('/v1/archives/'+source.file,reference.archiveUrl).href,
    archiveSha256:source.sha256,archiveByteSize:source.byteSize,
    minimumZoom:source.minzoom,maximumZoom:source.maxzoom,
    coverage:source.coverage==='WORLD'?WORLD_MAP_AREA:source.coverage,
    attribution:{...reference.attribution,text:source.attribution},
    rights:{...reference.rights,offlineAllowed:reference.rights.offlineAllowed&&source.offlineAllowed},
  }));
  const regional=config.geography.regional?.maps?national.sources.filter(s=>s.role!=='VECTOR_BASEMAP'||'outdoorContract' in s):[];
  const revision=createHash('sha256').update(JSON.stringify([national.catalogVersion,config.geography])).digest('hex').slice(0,24);
  return RockdevNationalMapCatalogSchema.parse({...national,catalogVersion:'geography-'+revision,sources:[...sources,...regional]});
}
