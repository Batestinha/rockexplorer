import {placeSelection,accessSelection} from '../src/map/selection-camera.js';
import {describe,it,expect} from 'vitest';
import {containerZoomSteps,containerBoundsCenter,containerCamera,CONTAINER_ZOOM_STEP} from '../src/map/container-zoom.js';
import {isMapContainerOpen,buildMapNodesV1,type HierarchyPlace} from '../src/map/hierarchy.js';
import {administrativeOpening,discoveryNodes} from '../src/map/marker-collapse.js';
import type {AdministrativeAssignment} from '../src/map/administrative-areas.js';
const bounds:[ [number,number],[number,number] ]=[[-9.5,37],[-6.5,42]];
describe('container opening and closing at screen fit',()=>{
 it.each([{width:1748,height:880},{width:390,height:740},{width:900,height:390}])('opens two steps before fit for $width × $height',screen=>{
  const steps=containerZoomSteps(bounds,screen)!;
  expect(steps.open).toBe(Math.floor((steps.fit+1e-7)/CONTAINER_ZOOM_STEP)*CONTAINER_ZOOM_STEP-2*CONTAINER_ZOOM_STEP);
  expect(steps.fitStep-steps.open).toBe(2*CONTAINER_ZOOM_STEP);
  expect(steps.open-steps.close).toBe(CONTAINER_ZOOM_STEP);
  expect(2**(steps.open-steps.fit)).toBeLessThan(1);
  expect(2**(steps.close-steps.fit)).toBeLessThanOrEqual(1);
  expect(containerCamera({bounds},screen,'close')?.zoom).toBe(steps.close);
 });
 it('opens two steps before exact fit and closes one further step out',()=>{
  expect(containerZoomSteps([[0,0],[360/1024,0]],{width:512,height:512})).toEqual({fit:10,fitStep:10,open:9.5,close:9.25});
 });
 it('uses the tighter rotated dimension and the short date-line span',()=>{
  const horizontal:[[number,number],[number,number]]=[[0,0],[1,0]];
  const landscape={width:1200,height:600};
  expect(containerZoomSteps(horizontal,{...landscape,bearing:90})!.fit).toBeCloseTo(containerZoomSteps(horizontal,landscape)!.fit-1);
  expect(containerZoomSteps([[179,0],[-179,1]],landscape)).toEqual(containerZoomSteps([[-1,0],[1,1]],landscape));
  expect(containerBoundsCenter([[179,0],[-179,1]])[0]).toBe(-180);
  expect(containerZoomSteps([[0,0],[0,0]],landscape)).toBeUndefined();
 });
 it.each(['REGION','AREA','SECTOR','CLIFF','SEARCH_AREA'] as const)('opens and closes %s with the footprint, including a selected container',kind=>{
  const place:HierarchyPlace={placeId:'container',parentPlaceId:null,name:'Container',kind,labelPoint:{coordinates:[-8,39]},
   footprint:{type:'Polygon',coordinates:[[[-9.5,37],[-6.5,37],[-6.5,42],[-9.5,42],[-9.5,37]]]}};
  const child:HierarchyPlace={placeId:'child',parentPlaceId:place.placeId,name:'Child',kind:'BOULDER',location:{coordinates:[-8,39]}};
  for(const screen of [{width:390,height:740},{width:1748,height:880}]){
   const viewport={west:-10,south:36,east:-6,north:43,containerScreen:screen},steps=containerZoomSteps(bounds,screen)!;
   for(const opened of [undefined,new Set([place.placeId])]){
    expect(isMapContainerOpen(place,steps.close,opened,viewport)).toBe(false);
    expect(isMapContainerOpen(place,steps.open,opened,viewport)).toBe(true);
    expect(isMapContainerOpen(place,steps.close,opened,{...viewport,west:100,east:104})).toBe(false);
   }
   expect(buildMapNodesV1([place,child],steps.close,viewport)[0]).toMatchObject({placeId:place.placeId,nextExpansionZoom:steps.open});
   expect(buildMapNodesV1([place,child],steps.open,viewport)[0]).toMatchObject({placeId:child.placeId});
  }
 });
 it.each([{width:390,height:740},{width:1748,height:880,bearing:35}])('uses the same sector and parking frame for natural opening, selection and Approaches on $width px',screen=>{
  const place:HierarchyPlace={placeId:'sector',parentPlaceId:null,name:'Sector',kind:'SECTOR',labelPoint:{coordinates:[-9,38]},
   footprint:{type:'Polygon',coordinates:[[[-9.001,37.999],[-8.999,37.999],[-8.999,38.001],[-9.001,37.999]]]},
   parkingBounds:[[-9.03,38.01],[-8.97,38.02]]};
  const child:HierarchyPlace={placeId:'child',parentPlaceId:place.placeId,name:'Rock',kind:'BOULDER',location:{coordinates:[-9,38]}};
  const viewport={west:-10,south:37,east:-8,north:39,containerScreen:screen};
  const selection=placeSelection(place as Parameters<typeof placeSelection>[0])!,access=accessSelection(place as Parameters<typeof accessSelection>[0],[])!;
  expect(selection.node.containerBounds).toEqual(access.node.containerBounds);expect(selection.intent).toBe('access');
  const steps=containerZoomSteps(access.node.containerBounds!,screen)!;
  expect(isMapContainerOpen(place,steps.close,undefined,viewport)).toBe(false);
  expect(isMapContainerOpen(place,steps.open,undefined,viewport)).toBe(true);
  expect(buildMapNodesV1([place,child],steps.close,viewport)[0]).toMatchObject({nextExpansionZoom:steps.open,containerBounds:access.node.containerBounds});
  expect(buildMapNodesV1([place,child],steps.open,viewport)[0]).toMatchObject({placeId:'child'});
 });
 it('keeps tiny containers usable when their fit boundary exceeds the camera limit',()=>{
  const screen={width:1200,height:800},tiny:[[number,number],[number,number]]=[[-8,39],[-7.999999,39.000001]];
  const place:HierarchyPlace={placeId:'tiny',parentPlaceId:null,name:'Tiny sector',kind:'SECTOR',labelPoint:{coordinates:[-8,39]},
   footprint:{type:'Polygon',coordinates:[[[-8,39],[-7.999999,39],[-7.999999,39.000001],[-8,39]]]}};
  const view={west:-9,south:38,east:-7,north:40,containerScreen:screen};
  expect(containerZoomSteps(tiny,screen)!.fit).toBeGreaterThan(22);
  expect(containerCamera({bounds:tiny},screen)!.zoom).toBe(22);
  expect(isMapContainerOpen(place,22,undefined,view)).toBe(true);
  const closed=containerCamera({bounds:tiny},screen,'close',22,22)!.zoom;
  expect(closed).toBe(21.75);expect(isMapContainerOpen(place,closed,undefined,view)).toBe(false);
  const area={id:'country:tiny',level:0 as const,name:'Tiny',label:[-8,39] as [number,number],openBounds:[-8,39,-7.999999,39.000001] as [number,number,number,number]};
  expect(administrativeOpening([{country:area,region:null}],22,undefined,screen).collapsedInto({country:area,region:null})).toBeNull();
 });
 it('keeps country/region clicks and automatic grouping at the same boundary for every family',()=>{
  const assignment:AdministrativeAssignment={country:{id:'country:PT',level:0,name:'Portugal',label:[-8,39.5],openBounds:[-9.5,37,-6.5,42]},
   region:{id:'region:north',level:1,name:'North',label:[-8,41],openBounds:[-9,40.5,-7,42]}};
  const screen={width:1200,height:800},steps=containerZoomSteps(bounds,screen)!;
  const items=(['SEARCH_AREA','CANDIDATE'] as const).map(family=>({key:family,family,point:[-8,41] as [number,number],weight:9,administrative:assignment}));
  const opening=administrativeOpening([assignment],steps.close,new Set(['country:PT']),screen);
  expect(opening.opensAt(assignment.country)).toBe(steps.open);
  for(const zoom of [steps.close,steps.open,steps.close]){
   const nodes=discoveryNodes(items,zoom,{screen});
   expect(nodes.every(node=>node.area?.id===(zoom===steps.open?'region:north':'country:PT'))).toBe(true);
  }
 });
});
