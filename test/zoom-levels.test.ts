import {describe,it,expect,vi} from 'vitest';
import {buildCatalogStyle} from '../src/map/catalog-style.js';
import {DEFAULT_MAP_ANNOTATIONS} from '../src/map/map-annotations.js';
import {displayedSourceMinimumZoom} from '../src/map/source-zoom.js';
import {osmLabelVisible} from '../src/map/osm-label-policy.js';
import {MAP_OBJECT_ZOOMS,MAP_ZOOM_LEVELS} from '../src/map/zoom-levels.js';
import {fittedZoom,sectorOpeningViewport} from '../src/map/selection-camera.js';
import {buildMapNodesV1,isMapContainerOpen,MAP_PLACE_EXPANSION_ZOOMS} from '../src/map/hierarchy.js';
import type {MapCatalog} from '../src/map/presentation-types.js';
const coverage={type:'Polygon' as const,coordinates:[[[-10,36],[-6,36],[-6,43],[-10,43],[-10,36]]]};
const common={sourceVersion:'1',maximumZoom:16,coverage};
const catalog:MapCatalog={sources:[
 {...common,sourceId:'world',kind:'VECTOR_PMTILES',role:'VECTOR_BASEMAP',minimumZoom:0,vectorSchema:'PROTOMAPS'},
 {...common,sourceId:'outdoor',kind:'VECTOR_PMTILES',role:'VECTOR_BASEMAP',minimumZoom:0,outdoorContract:'topomare.rockdev.outdoor-vector.v1'},
 {...common,sourceId:'trails',kind:'VECTOR_TRAILS_PMTILES',role:'TRAIL_OVERLAY',minimumZoom:0,sourceLayer:'trails'},
 {...common,sourceId:'routes',kind:'VECTOR_PMTILES',role:'AUTHORITY_ROUTES',minimumZoom:0,sourceLayer:'routes'},
 {...common,sourceId:'contours',kind:'VECTOR_PMTILES',role:'LIDAR_CONTOURS',minimumZoom:0,sourceLayer:'contours'},
]} as MapCatalog;
const style=buildCatalogStyle(catalog,'world',['trails','routes','contours'],{source:()=>({type:'vector',tiles:['/t/{z}/{x}/{y}']})},
 {...DEFAULT_MAP_ANNOTATIONS,buildingsEnabled:true,namesEnabled:true,poisEnabled:true,roadsEnabled:true});
const start=(id:string)=>{const layer=style.layers.find(l=>l.id===id);if(!layer)throw Error('missing '+id);return layer.minzoom;};
describe('one table of map zoom levels',()=>{
 it('gives every layer a zoom from the table',()=>{
  const levels=Object.values(MAP_ZOOM_LEVELS) as number[];
  const stray=style.layers.filter(l=>l.minzoom!==undefined&&!levels.includes(l.minzoom)).map(l=>`${l.id}=${l.minzoom}`);
  expect(style.layers.length).toBeGreaterThan(30);
  expect(stray).toEqual([]);
 });
 it('starts each object at its agreed level',()=>{
  expect(MAP_ZOOM_LEVELS).toEqual({overview:6,terrain:10,local:13,closeUp:15});
  for(const [id,zoom] of Object.entries({
   'rockdev-outdoor:outdoor:water':10,'rockdev-outdoor:outdoor:infrastructure':13,'rockdev-outdoor:outdoor:natural-lines':13,'rockdev-outdoor:outdoor:seasonal-water':13,
   'rockdev-outdoor:outdoor:buildings':13,'rockdev-outdoor:outdoor:roads-labels':13,'rockdev-outdoor:outdoor:trails-labels':15,
   'rockdev-outdoor:outdoor:barriers':15,'rockdev-outdoor:outdoor:gates':15,'rockdev-outdoor:outdoor:poi-symbols':15,
  }))expect([id,start(id)]).toEqual([id,zoom]);
  const ends=(suffix:string)=>style.layers.filter(l=>l.id.endsWith(suffix)).map(l=>l.minzoom);
  expect(ends(':routes')).toEqual([10]);expect(new Set(ends(':trails'))).toEqual(new Set([10]));expect(ends(':contour-labels')).toEqual([13]);expect(ends(':roads-casing')).toEqual([6]);
  expect(ends(':street-names')).toEqual([13]);expect(ends(':poi-labels')).toEqual([10]);expect(ends(':poi-icons')).toEqual([15]);expect(ends(':buildings-3d')).toEqual([15]);
 });
 it('lets a later source delay an object but never brings it forward',()=>{
  const late={...catalog,sources:catalog.sources.map(s=>s.sourceId==='trails'?{...s,minimumZoom:12}:s)} as MapCatalog;
  const delayed=buildCatalogStyle(late,'world',['trails'],{source:()=>({type:'vector',tiles:['/t/{z}/{x}/{y}']})});
  expect(delayed.layers.find(l=>l.id.endsWith(':trails'))?.minzoom).toBe(12);
 });
 it('starts trails and official routes at the terrain level',()=>{
  for(const role of ['TRAIL_OVERLAY','AUTHORITY_ROUTES'])expect(displayedSourceMinimumZoom({role,minimumZoom:0})).toBe(MAP_ZOOM_LEVELS.terrain);
  expect(displayedSourceMinimumZoom({role:'AUTHORITY_ROUTES',minimumZoom:12})).toBe(12);
 });
 it('holds unnamed point-of-interest icons until close-up on every engine',()=>{
  const icon={label_group:'pois',symbol:'parking',category:'parking',display_min_zoom:10};
  const controls={names:true,pois:true,trails:true,poiCategories:['parking']};
  expect(osmLabelVisible(icon,MAP_OBJECT_ZOOMS.unnamedPois-.1,controls)).toBe(false);
  expect(osmLabelVisible(icon,MAP_OBJECT_ZOOMS.unnamedPois,controls)).toBe(true);
 });
});
describe('sector fit without a map engine',()=>{
 const padding={left:0,right:0,top:0,bottom:0};
 it('fits a box to the tighter side of the screen and respects the cap',()=>{
  expect(fittedZoom([[0,0],[360/1024,0]],512,512,padding,22)).toBeCloseTo(10,6);
  expect(fittedZoom([[0,0],[1e-9,1e-9]],512,512,padding,18)).toBe(18);
  expect(fittedZoom([[0,0],[1,1]],100,100,{left:60,right:60,top:0,bottom:0},18)).toBeUndefined();
 });
 it('passes the actual screen into footprint-based sector opening',()=>{
  const point={coordinates:[-9,38] as [number,number]},cutoff=MAP_PLACE_EXPANSION_ZOOMS.SECTOR;
  for(const span of [.0005,.01,1])for(const width of [390,1200]){
   const sector={placeId:'sector',parentPlaceId:null,name:'Sector',kind:'SECTOR' as const,labelPoint:point,
    footprint:{type:'Polygon' as const,coordinates:[[[-9,38],[-9+span,38],[-9+span,38+span],[-9,38+span],[-9,38]]]}};
   const view=sectorOpeningViewport({west:-10,south:37,east:-7,north:40},[sector],{width,height:800});
   expect(view.containerScreen).toEqual({width,height:800,bearing:0});
   const fit=fittedZoom([[-9,38],[-9+span,38+span]],width,800,padding,22)!;
   const opening=Math.floor((fit+1e-7)*4)/4-.5;
   expect(isMapContainerOpen(sector,opening-.001,undefined,view)).toBe(false);
   expect(isMapContainerOpen(sector,opening,undefined,view)).toBe(true);
   expect(isMapContainerOpen({...sector,labelPoint:null},cutoff)).toBe(false);
   expect(isMapContainerOpen(sector,12,new Set(['sector']))).toBe(true);
  }
 });
 it('never emits a generic place pin and keeps its descendants reachable',()=>{
  const generic={placeId:'place',parentPlaceId:null,name:'Generic',kind:'PLACE' as const,labelPoint:{coordinates:[-9,38] as [number,number]}};
  const boulder={placeId:'boulder',parentPlaceId:'place',name:'Boulder',kind:'BOULDER' as const,location:generic.labelPoint};
  for(const zoom of [6,15,18])expect(buildMapNodesV1([generic,boulder],zoom).map(n=>n.kind==='PLACE'&&n.placeId)).toEqual(['boulder']);
 });
});
