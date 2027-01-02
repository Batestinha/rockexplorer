import {describe,it,expect} from 'vitest';
import type {Map as LibreMap} from 'maplibre-gl';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex,explorerIntersects} from '../src/climbing/explorer.js';
import {ClimbingEditorPlacesIndex,placeOpeningFields} from '../src/climbing/editor-places.js';
import {placeSelection,accessSelection,chooseMapGroup,exploreMapNode,mapPanelRightInset,mapPanelBottomInset,mapSheetInset,mapHierarchyViewport,fittedZoom} from '../src/map/selection-camera.js';
import {sheetHeight} from '../src/mobile-sheet.js';
import {openMapContainerIds,mapHierarchyExpansion,buildMapNodesV1,type HierarchyPlace} from '../src/map/hierarchy.js';
import {hierarchyContext,type FootprintPlace} from '../src/map/container-footprints.js';
import {containerZoomSteps,containerCamera,containerBoundsCenter,panelClearCenter} from '../src/map/container-zoom.js';

(globalThis as unknown as {window:unknown}).window??={matchMedia:()=>({matches:false})};
type Box=[[number,number],[number,number]];
const square=([[w,s],[e,n]]:Box):GeoJSON.Polygon=>({type:'Polygon',coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]]});
function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null,spatial:{point?:[number,number];footprint?:Box}={}):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,kind,parentId,revision:1,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:spatial.point?{type:'Point',coordinates:spatial.point}:null,footprint:spatial.footprint?square(spatial.footprint):null,
      precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
}
// Live Cabo da Roca, 2026-11-19: each container's outline is a few metres around its one positioned climb, while the
// sector's only parking (Espinhaço) lies ~950 m east. Opening the sector framed the parking at z16, where the area
// (z19) and region (z18.25) stayed closed, so the sector, its parking and its approach all disappeared.
const REGION:Box=[[-9.494854006650149,38.77279322633566],[-9.493359993693417,38.7739627736035]];
const AREA:Box=[[-9.494566222021946,38.773018510653955],[-9.493647778217033,38.773737489320006]];
const SECTOR:Box=[[-9.494279670742428,38.77324282941789],[-9.493934329251312,38.773513170578966]];
const CLIMB:[number,number]=[-9.494107,38.773378],PARKING:[number,number]=[-9.4831679,38.7719487];
const SCREEN={width:1735,height:975};
function caboDaRoca(){
  const parking=record('espinhaco','PARKING','farol-sul',{point:PARKING});parking.sectorIds=['arribas'];
  const unlocated=record('unlocated-parking','PARKING','farol-sul');unlocated.sectorIds=['arribas'];
  const retired=record('retired-parking','PARKING','cabo',{point:[-9.3,38.9]});retired.sectorIds=['arribas'];retired.stage='ARCHIVED';
  const rows=[record('cabo','REGION',null,{point:CLIMB,footprint:REGION}),record('farol-sul','AREA','cabo',{point:CLIMB,footprint:AREA}),
    record('arribas','SECTOR','farol-sul',{point:CLIMB,footprint:SECTOR}),record('rock','BOULDER','arribas',{point:CLIMB}),parking,unlocated,retired];
  return new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-11-19T00:00:00.000Z'})),new Map(),'cabo-da-roca');
}
// Rockdev reads the owner's editor places; RockDB maps explorer items. Both take the opening fields from core.
const rockdevPlaces=(explorer:ClimbingExplorerIndex)=>{const owner=new ClimbingEditorPlacesIndex(explorer);
  return ['cabo','farol-sul','arribas','rock'].map(id=>owner.place(id)!) as unknown as FootprintPlace[];};
const rockdbPlaces=(explorer:ClimbingExplorerIndex)=>['cabo','farol-sul','arribas','rock'].map(id=>{const item=explorer.item(id)!;
  const point=item.geometry?.type==='Point'?{coordinates:item.geometry.coordinates as [number,number]}:null;
  return {placeId:item.id,parentPlaceId:item.parentId,name:item.name,kind:item.kind as HierarchyPlace['kind'],location:point,labelPoint:point,
    footprint:item.extent?.type==='Polygon'||item.extent?.type==='MultiPolygon'?item.extent:null,...placeOpeningFields(item.details)} as FootprintPlace;});
function fakeMap(zoom:number,{width,height}=SCREEN,container:unknown={closest:()=>null}){
  const eased:{center?:[number,number];zoom?:number;offset?:[number,number]}[]=[];let current=zoom;
  const map={getCanvas:()=>({clientWidth:width,clientHeight:height}),getContainer:()=>container,getZoom:()=>current,getBearing:()=>0,
    getBounds:()=>({getWest:()=>-9.6,getSouth:()=>38.7,getEast:()=>-9.4,getNorth:()=>38.85}),
    project:()=>({x:width/2,y:height/2}),panBy:()=>undefined,
    cameraForBounds:(b:Box,o:{padding:{left:number;right:number;top:number;bottom:number};maxZoom:number})=>
      ({center:[(b[0][0]+b[1][0])/2,(b[0][1]+b[1][1])/2],zoom:fittedZoom(b,width,height,o.padding,o.maxZoom)}),
    easeTo:(o:{zoom?:number})=>{eased.push(o);if(o.zoom!==undefined)current=o.zoom;}};
  return {map:map as unknown as LibreMap,eased};
}
const viewport=(screen=SCREEN)=>({west:-9.6,south:38.7,east:-9.4,north:38.85,containerScreen:screen});

describe('owner opening boxes roll up the place tree (user 2026-11-19)',()=>{
  it('gives the sector, its area and its region one box holding the sector parking, ignoring unlocated and archived parkings',()=>{
    const explorer=caboDaRoca(),framed:Box=[[SECTOR[0][0],PARKING[1]],[PARKING[0],SECTOR[1][1]]];
    expect(explorer.item('arribas')!.details.parkingBounds).toEqual([PARKING,PARKING]);
    expect(explorer.item('arribas')!.details.openingBounds).toEqual(framed);
    expect(explorer.item('farol-sul')!.details.openingBounds).toEqual([[AREA[0][0],PARKING[1]],[PARKING[0],AREA[1][1]]]);
    expect(explorer.item('cabo')!.details.openingBounds).toEqual([[REGION[0][0],PARKING[1]],[PARKING[0],REGION[1][1]]]);
    expect(explorer.item('rock')!.details.openingBounds).toBeUndefined();
    expect(new ClimbingEditorPlacesIndex(explorer).place('cabo')!.openingBounds).toEqual(explorer.item('cabo')!.details.openingBounds);
  });
  it('publishes no opening box where the outline already holds everything',()=>{
    const rows=[record('r','REGION',null,{footprint:[[-9.1,38],[-8.9,38.2]]}),record('a','AREA','r',{footprint:[[-9.05,38.05],[-8.95,38.15]]}),
      record('s','SECTOR','a',{footprint:[[-9.01,38.09],[-8.99,38.11]]})];
    const parking=record('p','PARKING','a',{point:[-9.02,38.08]});parking.sectorIds=['s'];
    const explorer=new ClimbingExplorerIndex([...rows,parking].map(record=>({record,updatedAt:'2026-11-19T00:00:00.000Z'})),new Map(),'inside');
    expect(explorer.item('s')!.details.openingBounds).toEqual([[-9.02,38.08],[-8.99,38.11]]);
    expect(explorer.item('a')!.details.openingBounds).toBeUndefined();
    expect(explorer.item('r')!.details.openingBounds).toBeUndefined();
  });
  it('lets a parent without an outline open where its children fit',()=>{
    const rows=[record('r','REGION',null),record('s','SECTOR','r',{footprint:[[-9.01,38.09],[-8.99,38.11]]})];
    const explorer=new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-11-19T00:00:00.000Z'})),new Map(),'unplaced-parent');
    expect(explorer.item('r')!.details.openingBounds).toEqual([[-9.01,38.09],[-8.99,38.11]]);
    expect(placeSelection(rockdbPlaces2(explorer,['r'])[0]!)!.node.bounds).toEqual([[-9.01,38.09],[-8.99,38.11]]);
  });
});
const rockdbPlaces2=(explorer:ClimbingExplorerIndex,ids:string[])=>ids.map(id=>{const item=explorer.item(id)!;
  return {placeId:item.id,parentPlaceId:item.parentId,name:item.name,kind:item.kind as HierarchyPlace['kind'],labelPoint:item.geometry?.type==='Point'?item.geometry:null,location:null,
    footprint:item.extent?.type==='Polygon'?item.extent:null,...placeOpeningFields(item.details)} as FootprintPlace;});

describe('opening a sector framed with its parking keeps the whole branch open',()=>{
  it.each([['Rockdev',rockdevPlaces],['RockDB',rockdbPlaces]] as const)('%s: the camera lands where region, area, sector and access are open',(_app,read)=>{
    const places=read(caboDaRoca()),sector=places.find(p=>p.placeId==='arribas')!;
    for(const start of [8,12,21]){
      const {map,eased}=fakeMap(start);const selection=placeSelection(sector)!;const went=exploreMapNode(map,selection.node,{fitBounds:true,...selection});
      const zoom=eased[0]!.zoom!;
      expect(zoom).toBe(containerZoomSteps(selection.node.containerBounds!,SCREEN)!.open);
      // The camera says where it went, so the map can hold the chosen group open from there (hierarchy.ts `chosen`).
      expect(went).toBe(zoom);
      // Kept with the map, every reader of its viewport gets it: markers, tints and the pins of places without a position.
      chooseMapGroup(map,{placeId:'arribas',zoom});
      expect(mapHierarchyViewport(map,places).chosen).toEqual({placeId:'arribas',zoom});
      chooseMapGroup(map,undefined);
      expect(mapHierarchyViewport(map,places).chosen).toBeUndefined();
      const expansion=mapHierarchyExpansion(places,'arribas');
      expect([...openMapContainerIds(places,zoom,expansion,viewport())].sort()).toEqual(['arribas','cabo','farol-sul']);
      expect(hierarchyContext(places,'arribas',new Set(places.map(p=>p.placeId)),zoom,viewport()).accessSectorIds).toEqual(['arribas']);
      // The sector's members show, not the region's closed marker.
      expect(buildMapNodesV1(places,zoom,viewport(),expansion).map(node=>node.kind==='PLACE'?node.placeId:node.key)).toEqual(['rock']);
    }
    // The Approaches action frames the same box.
    expect(accessSelection(sector)!.node.containerBounds).toEqual(placeSelection(sector)!.node.containerBounds);
  });
  it('documents the bug: without rolled-up boxes the region stays closed at the sector frame',()=>{
    const places=rockdbPlaces(caboDaRoca()).map(({openingBounds:_dropped,...place})=>place as FootprintPlace);
    const sector=places.find(p=>p.placeId==='arribas')!,selection=placeSelection(sector)!;
    const zoom=containerZoomSteps(selection.node.containerBounds!,SCREEN)!.open;
    expect(zoom).toBe(16);
    expect(openMapContainerIds(places,zoom,mapHierarchyExpansion(places,'arribas'),viewport()).size).toBe(0);
    expect(buildMapNodesV1(places,zoom,viewport(),mapHierarchyExpansion(places,'arribas')).map(n=>n.kind==='PLACE'?n.placeId:n.key)).toEqual(['cabo']);
  });
  it('keeps every ancestor open at least as far out as each child, at any screen size',()=>{
    const places=rockdbPlaces(caboDaRoca()),byId=new Map(places.map(p=>[p.placeId,p]));
    for(const screen of [{width:390,height:740},SCREEN,{width:900,height:390,bearing:35}])for(const id of ['arribas','farol-sul']){
      const child=byId.get(id)!,parent=byId.get(child.parentPlaceId!)!;
      const steps=(place:FootprintPlace)=>containerZoomSteps(placeSelection(place)!.node.containerBounds!,screen)!.open;
      expect(steps(parent)).toBeLessThanOrEqual(steps(child));
    }
  });
});

describe('the desktop side panel',()=>{
  const panelled=(map:{left:number;right:number;top:number;bottom:number},panel:{left:number;right:number;top:number;bottom:number}|null)=>({
    closest:()=>({querySelector:()=>panel&&{getBoundingClientRect:()=>({...panel,width:panel.right-panel.left,height:panel.bottom-panel.top})}}),
    getBoundingClientRect:()=>({...map,width:map.right-map.left,height:map.bottom-map.top})});
  const MAP={left:175,right:1910,top:105,bottom:1080},PANEL={left:1557,right:1898,top:185,bottom:1068};
  it('measures the panel over the map from the shared workspace, and nothing on phones or without a panel',()=>{
    expect(mapPanelRightInset(panelled(MAP,PANEL) as unknown as Element)).toBe(353);
    expect(mapPanelRightInset(panelled(MAP,null) as unknown as Element)).toBe(0);
    expect(mapPanelRightInset(panelled(MAP,{...PANEL,left:1920,right:2200}) as unknown as Element)).toBe(0);
    const desktop=window.matchMedia;(window as unknown as {matchMedia:unknown}).matchMedia=()=>({matches:true});
    try{expect(mapPanelRightInset(panelled(MAP,PANEL) as unknown as Element)).toBe(0);}finally{(window as unknown as {matchMedia:unknown}).matchMedia=desktop;}
  });
  it('pans the opened frame clear of the panel at the same zoom the opening rule uses',()=>{
    const sector=rockdbPlaces(caboDaRoca()).find(p=>p.placeId==='arribas')!,selection=placeSelection(sector)!;
    const plain=fakeMap(12),covered=fakeMap(12,SCREEN,panelled(MAP,PANEL));
    exploreMapNode(plain.map,selection.node,{fitBounds:true,...selection});exploreMapNode(covered.map,selection.node,{fitBounds:true,...selection});
    expect(covered.eased[0]!.zoom).toBe(plain.eased[0]!.zoom);
    expect(plain.eased[0]!.offset!.map(Math.abs)).toEqual([0,0]);expect(covered.eased[0]!.offset![0]).toBe(-353/2);expect(Math.abs(covered.eased[0]!.offset![1])).toBe(0);
    // At that zoom the framed box is narrower than the uncovered map, so the parking stays left of the panel.
    const zoom=covered.eased[0]!.zoom!,[[w],[e]]=selection.node.containerBounds!;
    expect((e-w)/360*512*2**zoom).toBeLessThan(SCREEN.width-353);
  });
  it('gives Google and 3D the same panel-clear centre from containerCamera',()=>{
    const box:Box=[[-9.5,38.7],[-9.4,38.8]],center=containerBoundsCenter(box);
    const plain=containerCamera({bounds:box},SCREEN)!,clear=containerCamera({bounds:box},{...SCREEN,rightInset:353})!;
    expect(clear.zoom).toBe(plain.zoom);expect(plain.center).toEqual(center);
    // The camera moves east by half the panel, so the box centre shows in the middle of the uncovered map.
    expect((clear.center[0]-center[0])/360*512*2**clear.zoom).toBeCloseTo(353/2,6);expect(clear.center[1]).toBeCloseTo(center[1],9);
    // Turned so east is up, the uncovered middle lies north of the map's middle: the camera moves south instead.
    const turned=panelClearCenter(center,clear.zoom,{rightInset:353,bearing:90});
    expect(turned[0]).toBeCloseTo(center[0],9);expect(turned[1]).toBeLessThan(center[1]);
  });
});

describe('the phone bottom sheet, owned by Rockexplorer (user 2026-11-19)',()=>{
  const PHONE={width:390,height:844};
  const sheeted=(detent:string|null,mapBottom=844)=>({
    closest:()=>({querySelector:()=>detent===null?null:{dataset:{sheetDetent:detent}}}),
    getBoundingClientRect:()=>({left:0,right:390,top:0,bottom:mapBottom,width:390,height:mapBottom})});
  const onPhone=<T,>(run:()=>T):T=>{const w=window as unknown as {matchMedia:unknown;innerHeight?:number},media=w.matchMedia,height=w.innerHeight;
    w.matchMedia=()=>({matches:true});w.innerHeight=844;try{return run();}finally{w.matchMedia=media;w.innerHeight=height;}};
  it('takes the open sheet\'s target detent, only on compact layouts',()=>{
    expect(mapSheetInset(true,'intermediate',844,true)).toBe(sheetHeight('intermediate',844));
    expect(mapSheetInset(true,'intermediate',844,false)).toBe(0);expect(mapSheetInset(false,'near-full',844,true)).toBe(0);
    expect(mapSheetInset(true,'closed',844,true)).toBe(0);
    onPhone(()=>{
      expect(mapPanelBottomInset(sheeted('intermediate') as unknown as Element)).toBe(422);
      expect(mapPanelBottomInset(sheeted('peek') as unknown as Element)).toBe(sheetHeight('peek',844));
      // A map ending above the window bottom (an app toolbar below it) only loses the part the sheet covers.
      expect(mapPanelBottomInset(sheeted('intermediate',800) as unknown as Element)).toBe(378);
      expect(mapPanelBottomInset(sheeted(null) as unknown as Element)).toBe(0);
    });
    expect(mapPanelBottomInset(sheeted('intermediate') as unknown as Element)).toBe(0);
  });
  it('gives RockDB, which passes nothing, the same camera and opening screen as Rockdev, which passes its sheet',()=>onPhone(()=>{
    const sector=rockdbPlaces(caboDaRoca()).find(p=>p.placeId==='arribas')!,selection=placeSelection(sector)!;
    const rockdb=fakeMap(12,PHONE,sheeted('intermediate')),rockdev=fakeMap(12,PHONE,sheeted(null));
    exploreMapNode(rockdb.map,selection.node,{fitBounds:true,...selection});
    exploreMapNode(rockdev.map,selection.node,{fitBounds:true,...selection,bottomInset:422});
    expect(rockdb.eased[0]).toEqual(rockdev.eased[0]);expect(rockdb.eased[0]!.offset![1]).toBe(-211);
    expect(rockdb.eased[0]!.zoom).toBe(containerZoomSteps(selection.node.containerBounds!,{width:390,height:844-422})!.open);
    expect(mapHierarchyViewport(rockdb.map,[]).containerScreen).toEqual(mapHierarchyViewport(rockdev.map,[],422).containerScreen);
    expect(mapHierarchyViewport(rockdb.map,[]).containerScreen!.height).toBe(844-422);
  }));
  it('keeps the whole branch open above the sheet at the zoom the camera lands on',()=>onPhone(()=>{
    const places=rockdbPlaces(caboDaRoca()),sector=places.find(p=>p.placeId==='arribas')!,selection=placeSelection(sector)!;
    const {map,eased}=fakeMap(12,PHONE,sheeted('intermediate'));exploreMapNode(map,selection.node,{fitBounds:true,...selection});
    const zoom=eased[0]!.zoom!,view={...viewport(),containerScreen:mapHierarchyViewport(map,places).containerScreen};
    const expansion=mapHierarchyExpansion(places,'arribas');
    expect([...openMapContainerIds(places,zoom,expansion,view)].sort()).toEqual(['arribas','cabo','farol-sul']);
    expect(hierarchyContext(places,'arribas',new Set(places.map(p=>p.placeId)),zoom,view).accessSectorIds).toEqual(['arribas']);
  }));
});

describe('reviewed site scale and independent points',()=>{
  const index=(rows:ClimbingRecord[])=>new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-12-29T00:00:00.000Z'})),new Map(),'sites');
  it('keeps the pin, extent and search independent of the camera envelope',()=>{
    const r=record('r','REGION',null,{point:[10,20],footprint:[[10.02,20],[10.03,20.01]]});
    const explorer=index([r]),item=explorer.item('r')!;
    expect(item.geometry).toEqual(r.spatial.point);
    expect(item.extent).toEqual(r.spatial.footprint);
    expect(explorerIntersects(item,[9.999,19.999,10.001,20.001])).toBe(true);
    expect(explorerIntersects(item,[10.022,20.001,10.024,20.005])).toBe(true);
    expect(explorerIntersects(item,[10.01,20,10.011,20.01])).toBe(false);
    expect(placeSelection(rockdbPlaces2(explorer,['r'])[0]!)!.node.bounds).toEqual([[10,20],[10.03,20.01]]);
  });
  it.each([{width:390,height:740},{width:1746,height:930}])('reveals each tier without making a tiny branch a street-level region at $width',screen=>{
    const region=record('r','REGION',null,{point:[10,20]});
    Object.assign(region.spatial,{horizontalUncertaintyMetres:900,precision:'APPROXIMATE',evidenceIds:['rockingest:cartography:v1']});
    const child=record('a','AREA','r',{point:[10.00001,20]});
    const rows=[region,child,record('s','SECTOR','a',{point:[10.00002,20]})];
    const before=structuredClone(rows),explorer=index(rows),item=explorer.item('r')!;
    const places=rockdbPlaces2(explorer,['r','a','s']);
    const viewport={west:9,south:19,east:11,north:21,containerScreen:screen};
    const box=placeSelection(places[0]!)!.node.bounds;
    expect(box[1][1]-box[0][1]).toBeCloseTo(1800/111320,6);
    expect(new ClimbingEditorPlacesIndex(explorer).place('r')!.openingBounds).toEqual(box);
    expect(item.details.horizontalUncertaintyMetres).toBe(900);
    expect(item.details.parkingBounds).toBeUndefined();
    expect(item.extent).toBeNull();
    expect(explorerIntersects(item,[10.001,20,10.002,20.002])).toBe(false);
    for(const [zoom,placeId] of [[9,'r'],[13,'a'],[15,'s']] as const)
      expect(buildMapNodesV1(places,zoom,viewport)).toMatchObject([{placeId}]);
    expect(rows).toEqual(before);
  });
});
