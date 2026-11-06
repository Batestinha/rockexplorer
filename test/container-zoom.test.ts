import {describe,it,expect} from 'vitest';
import {hierarchyContext,type FootprintPlace} from '../src/map/container-footprints.js';
import {buildMapNodesV1,MAP_PLACE_EXPANSION_ZOOMS} from '../src/map/hierarchy.js';
import {sectorAccess} from '../src/map/access-visibility.js';
import {containerSelection,containerExploreMaximumZoom} from '../src/map/selection-camera.js';
import {containerFootprintGeoJson} from '../src/map/container-footprints.js';
const place=(placeId:string,kind:FootprintPlace['kind'],parentPlaceId:string|null):FootprintPlace=>({placeId,kind,parentPlaceId,name:placeId,labelPoint:{coordinates:[-9,38]},location:{coordinates:[-9,38]},footprint:{type:'Polygon',coordinates:[[[-9.01,37.99],[-8.99,37.99],[-8.99,38.01],[-9.01,37.99]]]}});
const places=[place('r','REGION',null),place('a','AREA','r'),place('s','SECTOR','a'),place('b','BOULDER','s'),place('s2','SECTOR','a'),place('search','SEARCH_AREA',null)],ids=new Set(places.map(p=>p.placeId));
describe('zoom-driven container overlays',()=>{
 it('keeps geographic pins fixed when the camera shows different parts of their sector',()=>{
  const sector=place('fixed','SECTOR',null),left=place('left','BOULDER','fixed'),right=place('right','BOULDER','fixed');
  left.location={coordinates:[-9.1,38]};right.location={coordinates:[-8.9,38]};
  for(const zoom of [12,15,18])for(const [west,east] of [[-9.12,-9.08],[-9.02,-8.98],[-8.92,-8.88]]){
   const nodes=buildMapNodesV1([sector,left,right],zoom,{west:west!,east:east!,south:37.99,north:38.01},{openContainerIds:[]});
   expect(nodes).toHaveLength(1);expect(nodes[0]).toMatchObject({placeId:'fixed',point:[-9,38]});
  }
  expect(buildMapNodesV1([sector,left,right],15,{west:0,east:1,south:40,north:41})).toEqual([]);
 });
 it.each(['REGION','AREA','SECTOR','SEARCH_AREA'] as const)('shares %s click framing and active polygon colors across adapters',kind=>{
  const selected=place('selected',kind,null);
  selected.footprint={type:'MultiPolygon',coordinates:[[[[-9.1,38],[-9,38],[-9,38.1],[-9.1,38]]],[[[-8.9,38],[-8.8,38],[-8.8,38.1],[-8.9,38]]]]};
  const selection=containerSelection(selected,[[-9.2,37.9]]);
  expect(selection?.node.bounds).toEqual(kind==='SECTOR'?[[-9.2,37.9],[-8.8,38.1]]:[[-9.1,38],[-8.8,38.1]]);
  expect(selection?.maximumZoom).toBe(containerExploreMaximumZoom(kind));
  const colors={REGION:'#7C3AED',AREA:'#06B6D4',SECTOR:'#E11D48'};
  for(const zoom of [6,13,15,18,6]){
   const context=hierarchyContext([selected],'selected',new Set(['selected']),zoom);
   const polygon=containerFootprintGeoJson(context.footprints,colors).features[0]!;
   expect(polygon.properties).toMatchObject({active:true,interactive:false,color:kind==='SEARCH_AREA'?'#FACC15':colors[kind],opacity:.12,width:3});
  }
 });
 it('fades sibling sectors only when a sector is explicitly opened, and keeps them clickable',()=>{
  const of=(context:ReturnType<typeof hierarchyContext>,id:string)=>context.footprints.find(f=>f.place.placeId===id);
  const opened=hierarchyContext(places,'s',ids,17);
  expect(of(opened,'s')).toMatchObject({active:true});expect(of(opened,'s')?.faded).toBeUndefined();
  expect(of(opened,'s2')).toMatchObject({faded:true,interactive:true});expect(of(opened,'a')?.faded).toBe(true);expect(of(opened,'r')?.faded).toBe(true);
  const insideOpened=hierarchyContext(places,'b',ids,17);expect(of(insideOpened,'s2')?.faded).toBe(true);
  const zoomed=hierarchyContext(places,undefined,ids,17);expect(zoomed.footprints.some(f=>f.faded)).toBe(false);
  const area=hierarchyContext(places,'a',ids,15);expect(area.footprints.some(f=>f.faded)).toBe(false);
  const properties=Object.fromEntries(containerFootprintGeoJson(opened.footprints).features.map(f=>[f.properties!.placeId,f.properties!]));
  expect(properties.s2).toMatchObject({lineOpacity:.3,width:1});expect(properties.s).toMatchObject({lineOpacity:1,width:3});
 });
 it('opens and closes boundaries and owned access with the existing marker thresholds',()=>{
  for(const [zoom,footprints,sectors,markers] of [
   [6,[],[],['r','search']],
   [MAP_PLACE_EXPANSION_ZOOMS.REGION,[],[],['r','search']],
   [13,['r'],[],['a','search']],
   [15,['r','a'],[],['s','s2','search']],
   [17,['r','a','s','s2'],['s','s2'],['b','s2','search']],
   [15,['r','a'],[],['s','s2','search']],
   [6,[],[],['r','search']],
  ] as const){
   const context=hierarchyContext(places,undefined,ids,zoom);
   expect(context.footprints.map(f=>f.place.placeId)).toEqual(footprints);expect(context.accessSectorIds).toEqual(sectors);
   expect(buildMapNodesV1(places,zoom).map(n=>n.kind==='PLACE'?n.placeId:n.key)).toEqual(markers);
   const data=sectorAccess({parkings:[{id:'parking',ownerSectorIds:['s']}],lines:[{id:'approach',ownerSectorIds:['s']}]},null,context.accessSectorIds);
   expect(data.parkings.length).toBe(sectors.length?1:0);expect(data.lines.length).toBe(sectors.length?1:0);
  }
 });
 it('keeps manual browsing, boulder ancestry, filters and hidden search areas consistent',()=>{
  const context=hierarchyContext(places,'b',ids,6);
  expect(context.accessSectorIds).toEqual(['s']);expect(context.footprints.some(f=>f.place.placeId==='search')).toBe(false);
  expect(hierarchyContext(places,undefined,new Set(['r','a','s2']),17).accessSectorIds).toEqual(['s2']);
  expect(hierarchyContext(places,'a',ids,18).accessSectorIds).toEqual([]);
  expect(hierarchyContext(places,'s',new Set(['b']),14).accessSectorIds).toEqual(['s']);
 });
 it('does not request remote-sector access when panning outside its bounds',()=>{
  const context=hierarchyContext(places,undefined,ids,18,{west:0,south:40,east:1,north:41});
  expect(context.accessSectorIds).toEqual([]);expect(context.footprints).toEqual([]);
 });
});
