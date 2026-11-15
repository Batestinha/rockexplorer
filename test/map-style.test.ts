import {describe,it,expect} from 'vitest';
import {buildCatalogStyle} from '../src/map/catalog-style.js';
import {DEFAULT_MAP_ANNOTATIONS} from '../src/map/map-annotations.js';
import type {MapCatalog} from '../src/map/presentation-types.js';
const catalog:MapCatalog={sources:[{sourceId:'base',sourceVersion:'1',kind:'VECTOR_PMTILES',role:'VECTOR_BASEMAP',
  minimumZoom:0,maximumZoom:14,vectorSchema:'PROTOMAPS',coverage:{type:'Polygon',coordinates:[[[-10,35],[-5,35],[-5,43],[-10,43],[-10,35]]]}}]};
describe('shared map style',()=>{
  it('keeps official route patterns visible above their underlying roads',()=>{
    const routes={...catalog.sources[0]!,sourceId:'official',role:'AUTHORITY_ROUTES',sourceLayer:'routes'};
    const style=buildCatalogStyle({sources:[...catalog.sources,routes]},'base',['official'],{source:()=>({type:'vector',tiles:['/tiles/{z}/{x}/{y}']})});
    const order=style.layers.map(l=>l.id);
    const road=order.findIndex(id=>id.endsWith('roads-fill')),route=order.findIndex(id=>id.endsWith('official:routes'));
    expect(road).toBeGreaterThan(-1);expect(route).toBeGreaterThan(road);
  });
  it('keeps topographic shade visible beyond the last archived DEM zoom',()=>{
    const dem={...catalog.sources[0]!,sourceId:'dem',kind:'RASTER_DEM_PMTILES',role:'LIDAR_DEM',minimumZoom:5,maximumZoom:14};
    const style=buildCatalogStyle({sources:[dem]},undefined,[],{source:()=>({type:'raster-dem',url:'pmtiles://dem.pmtiles'}),hillshade:true});
    const sources=Object.values(style.sources);
    expect(sources.length).toBeGreaterThan(0);
    for(const source of sources)expect(source).toMatchObject({minzoom:5,maxzoom:14});
  });
  it('changes tile transport without changing the presentation',()=>{
    const local=buildCatalogStyle(catalog,'base',[],{source:()=>({type:'vector',url:'pmtiles://base.pmtiles'})});
    const provider=buildCatalogStyle(catalog,'base',[],{source:()=>({type:'vector',tiles:['/api/tiles/{z}/{x}/{y}']})});
    expect(provider.layers).toEqual(local.layers);
    expect(provider.layers.some(layer=>layer.id==='rockdev-base:base:water')).toBe(true);
    expect(new Set(provider.layers.map(layer=>layer.id)).size).toBe(provider.layers.length);
  });
  it('applies shared road visibility and excludes unavailable offline sources',()=>{
    const ports={source:()=>({type:'vector' as const,tiles:['/tiles/{z}/{x}/{y}']})};
    const style=buildCatalogStyle(catalog,'base',[],ports,{...DEFAULT_MAP_ANNOTATIONS,roadsEnabled:false});
    expect(style.layers.find(layer=>layer.id.endsWith('roads-fill'))?.layout?.visibility).toBe('none');
    expect(buildCatalogStyle(catalog,'base',[],{...ports,available:()=>false}).sources).toEqual({});
  });
});
