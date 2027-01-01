import {describe,it,expect} from 'vitest';
import {hierarchyContext,type FootprintPlace} from '../src/map/container-footprints.js';
import {buildMapNodesV1,mapHierarchyExpansion,openMapContainerIds,MAP_PLACE_EXPANSION_ZOOMS} from '../src/map/hierarchy.js';
import {sectorAccess} from '../src/map/access-visibility.js';
import {accessSelection,containerSelection,containerExploreMaximumZoom,placeSelection} from '../src/map/selection-camera.js';
import {containerFootprintGeoJson} from '../src/map/container-footprints.js';
import {containerZoomSteps} from '../src/map/container-zoom.js';
import {groupBorderStyle} from '../src/map/group-borders.js';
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
  // Every container frames the owner's opening box: its outline plus the access of everything inside it (2026-11-19).
  expect(containerSelection(selected)?.node.bounds).toEqual([[-9.1,38],[-8.8,38.1]]);
  const selection=containerSelection({...selected,openingBounds:[[-9.12,37.99],[-9.12,37.99]]});
  expect(selection?.node.bounds).toEqual([[-9.12,37.99],[-8.8,38.1]]);
  expect(selection?.maximumZoom).toBe(22);
  const colors={REGION:'#7C3AED',AREA:'#06B6D4',SECTOR:'#E11D48'};
  for(const zoom of [6,13,15,18,6]){
   const context=hierarchyContext([selected],'selected',new Set(['selected']),zoom);
   // A search area draws its own boundary. A sector, an area or a region never draws a stored outline: its border is a
   // wash over what its members cover (group-borders.ts; user, 2027-01-01).
   const drawn=containerFootprintGeoJson(context.footprints,colors).features;
   if(kind==='SEARCH_AREA')expect(drawn[0]!.properties).toMatchObject({active:true,interactive:false,color:'#FACC15',opacity:.12,width:3});
   else{
    expect(drawn).toEqual([]);
    const border=selected.footprint as GeoJSON.MultiPolygon;
    const [wash]=containerFootprintGeoJson([],colors,[{placeId:'selected',name:'selected',kind,border,active:context.footprints[0]!.active,interactive:false}]).features;
    expect(wash!.properties).toMatchObject({active:true,interactive:false,wash:true,color:colors[kind],tint:groupBorderStyle(kind,true).opacity});
    expect(wash!.properties!.width).toBeUndefined();
   }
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
  // The opened sector's wash is the stronger one; its siblings' fade to well under their resting tint.
  const square:GeoJSON.Polygon={type:'Polygon',coordinates:[[[-9,38],[-8.99,38],[-8.99,38.01],[-9,38]]]};
  const borders=opened.footprints.filter(f=>f.place.kind==='SECTOR').map(f=>({placeId:f.place.placeId,name:f.place.name,kind:'SECTOR' as const,border:square,active:f.active,interactive:f.interactive,faded:f.faded}));
  const properties=Object.fromEntries(containerFootprintGeoJson([],undefined,borders).features.map(f=>[f.properties!.placeId,f.properties!]));
  expect(properties.s2).toMatchObject({tint:.138,interactive:true});expect(properties.s).toMatchObject({tint:.36});
  expect(properties.s2!.tint).toBeLessThan(groupBorderStyle('SECTOR',false).opacity);
 });
 it('opens and closes boundaries and owned access with the existing marker thresholds',()=>{
  for(const [zoom,footprints,sectors,markers] of [
   [6,[],[],['r','search']],
   [MAP_PLACE_EXPANSION_ZOOMS.REGION,[],[],['r','search']],
   [13,['r'],[],['a','search']],
   // Overlapping sectors share one group marker (user decision, 2026-11-12); they part as their sector opens.
   [15,['r','a'],[],['group:place:s:place:s2','search']],
   [17,['r','a','s','s2'],['s','s2'],['b','s2','search']],
   [15,['r','a'],[],['group:place:s:place:s2','search']],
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

import {exploreMapNode,focusMapObject,fittedZoom} from '../src/map/selection-camera.js';
import type {Map as LibreMap} from 'maplibre-gl';
// A map stand-in: cameraForBounds is fittedZoom, which matches MapLibre's on an unrotated map.
function fakeMap(zoom:number,width=1440,height=900){
  const eased:{center?:unknown;zoom?:number}[]=[],panned:unknown[]=[];let current=zoom;
  const map={getCanvas:()=>({clientWidth:width,clientHeight:height}),getContainer:()=>({closest:()=>null}),getZoom:()=>current,getBearing:()=>0,
    project:()=>({x:width/2,y:height/2}),panBy:(offset:unknown)=>panned.push(offset),
    cameraForBounds:(b:[[number,number],[number,number]],o:{padding:{left:number;right:number;top:number;bottom:number};maxZoom:number})=>
      ({center:[(b[0][0]+b[1][0])/2,(b[0][1]+b[1][1])/2],zoom:fittedZoom(b,width,height,o.padding,o.maxZoom)}),
    easeTo:(o:{zoom?:number})=>{eased.push(o);if(o.zoom!==undefined)current=o.zoom;}};
  return {map:map as unknown as LibreMap,eased,panned};
}
const desktop={left:72,right:Math.min(440,1440*.4),top:88,bottom:72};
(globalThis as unknown as {window:unknown}).window??={matchMedia:()=>({matches:false})};
const sectorAt=(placeId:string,half:number):FootprintPlace=>({placeId,kind:'SECTOR',parentPlaceId:null,name:placeId,labelPoint:{coordinates:[-9,38]},location:{coordinates:[-9,38]},
  footprint:{type:'Polygon',coordinates:[[[-9-half,38-half],[-9+half,38-half],[-9+half,38+half],[-9-half,38+half],[-9-half,38-half]]]}});
describe('container open framing (user 2026-11-13)',()=>{
 it('pans only the distance a visible object needs to clear the panel',()=>{
  const {map,eased,panned}=fakeMap(21);
  map.project=(()=>({x:1100,y:450})) as LibreMap['project'];
  focusMapObject(map,[-9,38]);expect(eased).toEqual([]);expect(panned).toEqual([[100,0]]);expect(map.getZoom()).toBe(21);
 });
 it('locates an offscreen object without zooming back out',()=>{
  const {map,eased}=fakeMap(21);map.project=(()=>({x:1600,y:450})) as LibreMap['project'];
  focusMapObject(map,[-9,38]);expect(eased).toEqual([expect.objectContaining({center:[-9,38],zoom:21})]);
 });
 it('allows an explicit overview to zoom out',()=>{
  const selection=containerSelection(sectorAt('overview',.002))!,{map,eased}=fakeMap(21);
  exploreMapNode(map,selection.node,{intent:'overview'});
  expect(eased[0]!.zoom).toBe(containerZoomSteps(selection.node.bounds,{width:1440,height:900})!.fitStep);
 });
 it.each(['BOULDER','CLIMBING_FACILITY'] as const)('selects a visible %s without changing its zoom or position',kind=>{
  for(const half of [0.000001,.01])for(const zoom of [13,16,22]){
   const object={...sectorAt('object',half),kind},selection=placeSelection(object)!;
   expect(containerSelection(object)).toBeUndefined();
   const {map,eased,panned}=fakeMap(zoom);exploreMapNode(map,selection.node,{...selection,fitBounds:true});
   expect(eased).toHaveLength(0);expect(panned).toHaveLength(0);expect(map.getZoom()).toBe(zoom);
  }
 });
 it.each(['BOULDER','CLIMBING_FACILITY'] as const)('opens a %s picked at world or region scale at its neighbourhood zoom (e7, 2026-11-20)',kind=>{
  for(const zoom of [2,6,12.9]){
   const object={...sectorAt('object',0.000001),kind},selection=placeSelection(object)!;
   const {map,eased}=fakeMap(zoom);exploreMapNode(map,selection.node,{...selection,fitBounds:true});
   expect(eased).toEqual([expect.objectContaining({center:selection.node.point,zoom:16})]);
  }
 });
 it('opens two steps before the entire sector and parking fit boundary',()=>{
  // The owner's parking box frames it (approaches start at a parking); a winding approach line never pushes it out.
  const selection=containerSelection({...sectorAt('big',.004),parkingBounds:[[-9.03,37.985],[-8.975,38.02]]})!;
  expect(selection.node.bounds).toEqual([[-9.03,37.985],[-8.975,38.02]]);
  const {map,eased}=fakeMap(12);exploreMapNode(map,selection.node,{...selection,fitBounds:true});
  const steps=containerZoomSteps(selection.node.containerBounds!,{width:1440,height:900})!;
  expect(eased).toHaveLength(1);expect(eased[0]!.zoom).toBe(steps.open);
  expect(steps.open).toBe(steps.fitStep-.5);
 });
 it('uses the exact sector opening step from either direction; close uses the preceding step',()=>{
  const selection=containerSelection({...sectorAt('s',.002),parkingBounds:[[-9.006,37.997],[-9.006,37.997]]})!;
  const fitted=containerZoomSteps(selection.node.containerBounds!,{width:1440,height:900})!.open;
  const far=fakeMap(6);exploreMapNode(far.map,selection.node,{...selection,fitBounds:true});
  expect(far.eased[0]!.zoom).toBeCloseTo(fitted,6);expect(fitted).toBeGreaterThan(6);
  const close=fakeMap(21);exploreMapNode(close.map,selection.node,{...selection,fitBounds:true});
  expect(close.eased[0]!.zoom).toBe(fitted);expect(fitted).toBeLessThan(21);
  // A PLACE node opened without fitBounds follows the same frame instead of jumping to its expansion zoom.
  const explored=fakeMap(10);exploreMapNode(explored.map,selection.node,{maximumZoom:selection.maximumZoom});
  expect(explored.eased[0]!.zoom).toBeCloseTo(fitted,6);
  exploreMapNode(explored.map,selection.node,{direction:'close'});
  expect(explored.eased[1]!.zoom).toBe(fitted-.25);
 });
 it('frames every linked parking, including one 20 km away',()=>{
  const near:[number,number]=[-9+1000/(111_320*Math.cos(38*Math.PI/180))+.003,38],far:[number,number]=[-9,38+20_000/111_320];
  const selection=containerSelection({...sectorAt('s',.003),parkingBounds:[[far[0],near[1]],[near[0],far[1]]]})!;
  expect(selection.node.bounds).toEqual([[-9.003,37.997],[near[0],far[1]]]);
 });
 it('fits exactly the borders of a sector without parkings',()=>{
  const selection=containerSelection(sectorAt('lonely',.003))!;
  expect(selection.node.bounds).toEqual([[-9.003,37.997],[-8.997,38.003]]);
  const {map,eased}=fakeMap(9);exploreMapNode(map,selection.node,{...selection,fitBounds:true});
  expect(eased[0]!.zoom).toBe(containerZoomSteps(selection.node.bounds,{width:1440,height:900})!.open);
 });
 it('frames a point-only container with its parking, and gives one without any its capped expansion zoom',()=>{
  const point:FootprintPlace={placeId:'pt',kind:'SECTOR',parentPlaceId:null,name:'pt',labelPoint:{coordinates:[-9,38]},location:{coordinates:[-9,38]},footprint:null};
  const withParking=containerSelection({...point,parkingBounds:[[-9.01,37.995],[-9.01,37.995]]})!;
  expect(withParking.node.bounds).toEqual([[-9.01,37.995],[-9,38]]);
  const framed=fakeMap(8);exploreMapNode(framed.map,withParking.node,{fitBounds:true,maximumZoom:withParking.maximumZoom});
  expect(framed.eased[0]!.zoom).toBe(containerZoomSteps(withParking.node.bounds,{width:1440,height:900})!.open);
  const alone=containerSelection(point)!;
  const fixed=fakeMap(8);exploreMapNode(fixed.map,alone.node,{fitBounds:true,maximumZoom:alone.maximumZoom});
  expect(fixed.eased[0]!.zoom).toBe(Math.min(alone.node.nextExpansionZoom!,containerExploreMaximumZoom('SECTOR')));
  expect(fixed.eased[0]!.zoom).toBe(17);
 });
 it('frames access for every container kind, and keeps the shared opening thresholds for unselected containers',()=>{
  const area={...sectorAt('area',.002),kind:'AREA' as const};
  expect(containerSelection({...area,openingBounds:[[-9.01,38],[-9.01,38]]})!.node.bounds).toEqual([[-9.01,37.998],[-8.998,38.002]]);
  // Only a sector owns parkings directly; an area's access reaches it through its rolled-up opening box.
  expect(containerSelection({...area,parkingBounds:[[-9.01,38],[-9.01,38]]})!.node.bounds).toEqual([[-9.002,37.998],[-8.998,38.002]]);
  for(const zoom of [MAP_PLACE_EXPANSION_ZOOMS.SECTOR,MAP_PLACE_EXPANSION_ZOOMS.SECTOR+.001]){
   const opened=hierarchyContext(places,undefined,ids,zoom).footprints.map(f=>f.place.placeId);
   expect(opened.includes('s')).toBe(zoom>MAP_PLACE_EXPANSION_ZOOMS.SECTOR);
  }
  // A count group still zooms until it splits.
  const {map,eased}=fakeMap(10);
  exploreMapNode(map,{kind:'COUNT_GROUP',key:'g',point:[-9,38],bounds:[[-9.001,37.999],[-8.999,38.001]],immediateMemberCount:2,underlyingPlaceCount:2,children:[],nextExpansionZoom:20} as never);
  expect(eased[0]!.zoom).toBe(20);
 });
});


describe('explicit approach-tab camera',()=>{
 it.each([6,21])('frames the entire sector and every parking from zoom %s',zoom=>{
  const sector={...sectorAt('s',.003),parkingBounds:[[-9.02,37.985],[-8.97,38.2]] as [[number,number],[number,number]]};
  const selection=accessSelection(sector)!;
  expect(selection.node.containerBounds).toEqual(placeSelection(sector)!.node.containerBounds);
  expect(selection.node.containerBounds).toEqual([[-9.02,37.985],[-8.97,38.2]]);
  const {map,eased}=fakeMap(zoom);exploreMapNode(map,selection.node,selection);
  const steps=containerZoomSteps(selection.node.bounds,{width:1440,height:900})!;
  expect(eased[0]!.zoom).toBe(Math.floor(steps.fit*4)/4-.5);
 });
 it('uses the complete multipart sector when there are no parkings',()=>{
  const sector={...sectorAt('multi',.003),footprint:{type:'MultiPolygon' as const,coordinates:[sectorAt('a',.003).footprint!.coordinates,[[[-9.1,38.1],[-9.09,38.1],[-9.09,38.11],[-9.1,38.1]]]]}};
  const selection=accessSelection(sector)!;
  expect(selection.node.bounds).toEqual([[-9.1,37.997],[-8.997,38.11]]);
  const {map,eased}=fakeMap(21);exploreMapNode(map,selection.node,selection);
  expect(eased[0]!.zoom).toBe(containerZoomSteps(selection.node.bounds,{width:1440,height:900})!.fitStep-.5);
 });
 it('frames a point-only sector with parking and ignores invalid parking positions',()=>{
  const sector={...sectorAt('point',.003),footprint:null,parkingBounds:[[-9.01,37.99],[-9.01,37.99]] as [[number,number],[number,number]]};
  const selection=accessSelection(sector)!;
  expect(selection.node.bounds).toEqual([[-9.01,37.99],[-9,38]]);
  const {map,eased}=fakeMap(21);exploreMapNode(map,selection.node,selection);
  expect(eased[0]!.zoom).toBe(containerZoomSteps(selection.node.bounds,{width:1440,height:900})!.fitStep-.5);
  // A malformed box is ignored as a whole: the sector keeps its own point.
  expect(accessSelection({...sector,parkingBounds:[[-9.01,37.99],[NaN,38]]})!.node.bounds).toEqual([[-9,38],[-9,38]]);
 });
});

describe('boulder selection in a collapsed hierarchy',()=>{
 const boulder={...place('rock','BOULDER','sector'),footprint:null};
 const select=placeSelection(boulder)!;
 const view=(width:number,height:number)=>({west:-10,east:-8,south:37,north:39,containerScreen:{width,height}});
 const visible=(places:FootprintPlace[],zoom:number,width:number,height:number)=>{
  const expansion=mapHierarchyExpansion(places,'rock'),viewport=view(width,height);
  expect(openMapContainerIds(places,zoom,expansion,viewport).has('sector')).toBe(true);
  expect(buildMapNodesV1(places,zoom,viewport,expansion)).toContainEqual(expect.objectContaining({placeId:'rock'}));
 };
 it.each([[1440,940,0],[412,860,340]])('frames an on-screen coordinate inside a closed sector at %i px',(w,h,inset)=>{
  const sector=sectorAt('sector',.002),places=[sector,boulder];
  const open=containerZoomSteps(containerSelection(sector)!.node.bounds,{width:w,height:h-inset})!.open;
  const {map}=fakeMap(13,w,h);
  exploreMapNode(map,select.node,{...select,hierarchyPlaces:places,bottomInset:inset});
  expect(map.getZoom()).toBe(Math.min(open,17));
  visible(places,map.getZoom(),w,h-inset);
 });
 it('reveals only the selected branch when the viewport arrives after the camera',()=>{
  const {map}=fakeMap(6);
  exploreMapNode(map,select.node,select);
  const sector=sectorAt('sector',.0001),places=[sector,boulder],zoom=map.getZoom();
  expect(zoom).toBe(17);
  visible(places,zoom,1440,900);
  expect(openMapContainerIds(places,zoom,undefined,view(1440,900)).size).toBe(0);
  expect(openMapContainerIds(places,zoom,mapHierarchyExpansion(places,'rock'),view(1440,900))).toEqual(new Set(['sector']));
  expect(openMapContainerIds(places,zoom-.25,mapHierarchyExpansion(places,'rock'),view(1440,900)).size).toBe(0);
 });
 it('retains the current zoom for a visible boulder, including when a parent is tiny',()=>{
  for(const [zoom,half] of [[15,.03],[20,.0001]] as const){
   const {map,eased,panned}=fakeMap(zoom);
   exploreMapNode(map,select.node,{...select,hierarchyPlaces:[sectorAt('sector',half),boulder]});
   expect(eased).toEqual([]);expect(panned).toEqual([]);
  }
 });
});
