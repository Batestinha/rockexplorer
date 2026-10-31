import {readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import {ConfigurationSchema} from '../src/configuration.js';
import {archiveMapCatalog} from '../src/map-catalog.js';
const fixture=JSON.parse(readFileSync(new URL('./configuration.json',import.meta.url),'utf8'));
describe('shared archive catalog',()=>{
 it('uses the configured world archive while retaining regional overlays and licence evidence',()=>{
  const raw=structuredClone(fixture),base=raw.national.sources[0];
  raw.national.sources.push({sourceId:'regional-vector',sourceVersion:'v1',title:'Regional',kind:'VECTOR_PMTILES',role:'VECTOR_BASEMAP',vectorSchema:'PROTOMAPS',coverage:base.coverage,minimumZoom:0,maximumZoom:15,defaultPriority:1,attribution:base.attribution,rights:{...base.rights,redistributionAllowed:true,offlineAllowed:true},archiveUrl:'https://maps.example.test/regional.pmtiles',archiveSha256:'b'.repeat(64),archiveByteSize:100});
  const config=ConfigurationSchema.parse(raw),regional=config.national.sources[1]!;
  config.geography.maps=[{id:'world',title:'World',revision:'world-1',file:'world.pmtiles',sha256:'a'.repeat(64),byteSize:12345,minzoom:0,maxzoom:15,coverage:'WORLD',vectorSchema:'PROTOMAPS',attribution:'© OpenStreetMap contributors · Protomaps',offlineAllowed:true}];
  config.geography.regional={coverage:'WORLD',maps:true,searchDownloads:false,routing:false,inspection:false,access:false};
  const catalog=archiveMapCatalog(config),world=catalog.sources.find(s=>s.sourceId==='world')!;
  expect(world).toMatchObject({archiveSha256:'a'.repeat(64),archiveByteSize:12345,minimumZoom:0,maximumZoom:15,rights:regional.rights});
  expect('archiveUrl' in world&&world.archiveUrl.endsWith('/v1/archives/world.pmtiles')).toBe(true);
  expect(catalog.sources.some(s=>s.sourceId===regional.sourceId)).toBe(false);
  expect(catalog.sources.some(s=>s.sourceId==='ortofotos')).toBe(true);
  expect(catalog.catalogVersion).not.toBe(config.national.catalogVersion);
 });
 it('keeps regional-only configurations unchanged',()=>{
  const config=ConfigurationSchema.parse(fixture);config.geography.maps=[];
  expect(archiveMapCatalog(config)).toEqual(config.national);
 });
});
