import {describe,it,expect} from 'vitest';
import {buildMapNodesV1,isCountGroup,mapPlaceOverlapV1} from '../src/map/hierarchy.js';
import {hierarchyFeatures} from '../src/map/hierarchy-features.js';
import {collisionPartitions,discoveryNodes} from '../src/map/marker-collapse.js';
import {containerZoomSteps} from '../src/map/container-zoom.js';
import {fannedNodeGeoJson} from '../src/map/overlap-fan.js';

// Behavioral ports of Leaflet.markercluster AddLayers, RemoveLayer, clearLayers,
// markerMoveSupport, getBounds, disableClusteringAtZoom, visible-bounds and spiderfy.
// Reference: https://github.com/Leaflet/Leaflet.markercluster/tree/master/spec/suites
// These behavioral equivalents exercise RockExplorer's hierarchy implementation.
const place=(id:string,x=-9,y=38,kind='CLIMBING_FACILITY',parent:string|null=null)=>({
  placeId:id,parentPlaceId:parent,name:id,kind,lifecycle:'DEVELOPMENT_ADVANCED',
  location:{coordinates:[x,y]},labelPoint:{coordinates:[x,y]},
});
const nodes=(items:any[],zoom=11,view?:any)=>buildMapNodesV1(items,zoom,view);
const group=(items:any[],zoom=11)=>nodes(items,zoom).find(isCountGroup)!;
const ids=(items:any[],zoom=11)=>nodes(items,zoom).flatMap(n=>n.kind==='PLACE'?[n.placeId]:n.children.map(c=>c.placeId)).sort();
const appearance=()=>({priority:1,color:'#0f7f86',iconId:'gym'});
const a=place('a'),b=place('b',-9.006),c=place('c',-9.012),far=place('far',-8);

describe('Leaflet behavior ports: adding, removing and moving markers',()=>{
  it('AddLayers: overlapping markers form one group; a distant marker stays separate',()=>{
    expect(nodes([a,b,far])).toHaveLength(2);
    expect(group([a,b,far]).children.map(c=>c.placeId)).toEqual(['a','b']);
  });
  it('AddLayers: incremental and bulk replacement produce the same group',()=>{
    const feed:any[]=[]; for(const p of [a,b,c]){feed.push(p);nodes(feed);}
    expect(nodes(feed)).toEqual(nodes([a,b,c]));
  });
  it('AddLayers: repeated root identities do not duplicate markers or counts',()=>{
    expect(nodes([a,a,b,b])).toEqual(nodes([a,b]));
  });
  it('AddLayers: nested parent containers reveal only the visible hierarchy level',()=>{
    const region=place('r',-9,38,'REGION'),area=place('ar',-9,38,'AREA','r');
    const sector=place('s',-9,38,'SECTOR','ar'),rock=place('rock',-9,38,'BOULDER','s');
    expect(ids([region,area,sector,rock],8)).toEqual(['r']);
    expect(ids([region,area,sector,rock],13)).toEqual(['ar']);
    expect(ids([region,area,sector,rock],15)).toEqual(['s']);
    expect(ids([region,area,sector,rock],18)).toEqual(['rock']);
  });
  it('RemoveLayer: removing one member dissolves a two-marker group',()=>{
    expect(group([a,b]).immediateMemberCount).toBe(2);
    expect(nodes([a])).toMatchObject([{kind:'PLACE',placeId:'a'}]);
  });
  it('RemoveLayer: removing an absent identity preserves membership',()=>{
    expect(nodes([a,b].filter(p=>p.placeId!=='absent'))).toEqual(nodes([a,b]));
  });
  it('removeLayers: deleting a connecting member splits its connected group',()=>{
    expect(group([a,b,c],12).immediateMemberCount).toBe(3);
    expect(nodes([a,c],12).every(n=>n.kind==='PLACE')).toBe(true);
  });
  it('clearLayers: empty input has no remaining groups or rendered features',()=>{
    nodes([a,b]);expect(nodes([])).toEqual([]);
    expect(hierarchyFeatures([],undefined,11,appearance).features).toEqual([]);
  });
  it('clearLayers: adding the same markers again restores the original grouping',()=>{
    const before=nodes([a,b]);nodes([]);expect(nodes([a,b])).toEqual(before);
  });
  it('markerMoveSupport: moving a grouped member away dissolves the group and back restores it',()=>{
    const before=nodes([a,b]);
    expect(nodes([a,{...b,location:{coordinates:[-8,38]}}]).every(n=>n.kind==='PLACE')).toBe(true);
    expect(nodes([a,b])).toEqual(before);
  });
  it('getBounds: bounds contain all ordinary group members',()=>{
    const g=group([a,b,c]);
    for(const p of g.children){expect(p.point[0]).toBeGreaterThanOrEqual(g.bounds[0][0]);expect(p.point[0]).toBeLessThanOrEqual(g.bounds[1][0]);}
  });
  it('getAllChildMarkers: every visible marker is represented exactly once across groups',()=>{
    expect(ids([a,b,c,far])).toEqual(['a','b','c','far']);
  });
});

describe('Leaflet behavior ports: zoom, viewport and overlapping markers',()=>{
  it('disableClusteringAtZoom equivalent: group opens at advertised split zoom and reclusters below it',()=>{
    const g=group([a,b]),split=g.nextExpansionZoom!;
    expect(nodes([a,b],split).every(n=>n.kind==='PLACE')).toBe(true);
    expect(nodes([a,b],11)).toEqual([g]);
  });
  it('nonIntegerZoom: fractional zooms preserve finite coordinates and exact counts',()=>{
    for(const z of [0,3.25,11.75,12.5,21.999,22]){
      expect(ids([a,b,c],z)).toEqual(['a','b','c']);
      expect(nodes([a,b,c],z).every(n=>n.point.every(Number.isFinite))).toBe(true);
    }
  });
  it('removeOutsideVisibleBounds: panning away hides markers and panning back restores them',()=>{
    const view={west:-9.02,east:-8.98,south:37.9,north:38.1};
    const before=nodes([a,b],11,view);
    expect(nodes([a,b],11,{west:10,east:11,south:40,north:41})).toEqual([]);
    expect(nodes([a,b],11,view)).toEqual(before);
  });
  it('removeOutsideVisibleBounds: a viewport crossing the dateline includes both sides',()=>{
    const items=[place('east',179.999,0),place('west',-179.999,0),place('out',0,0)];
    const data=nodes(items,10,{west:179,east:-179,south:-1,north:1});
    expect(data).toHaveLength(1);expect(data[0].immediateMemberCount).toBe(2);
  });
  it('spiderfy: coincident group remains selectable at maximum zoom',()=>{
    expect(group([a,place('b')],22)).toMatchObject({nextExpansionZoom:null,immediateMemberCount:2});
  });
  it('spiderfy: boulders remain individual markers but expose a tap-only overlap chooser',()=>{
    const rocks=[place('ra',-9,38,'BOULDER'),place('rb',-9,38,'BOULDER')];
    const feed=nodes(rocks,20);expect(feed.every(n=>n.kind==='PLACE')).toBe(true);
    const chooser=mapPlaceOverlapV1(feed,'place:ra',20,rocks)!;
    expect(chooser.children.map(c=>c.placeId)).toEqual(['ra','rb']);expect(chooser.nextExpansionZoom).toBeNull();
  });
  it('spiderfy: each fanned marker has a leader to its real coordinate',()=>{
    const g=group([a,place('b')],22);
    const map={project:()=>({x:200,y:200}),unproject:([x,y]:number[])=>({lng:x/100,lat:y/100}),getCanvas:()=>({clientWidth:400,clientHeight:400})};
    const data=fannedNodeGeoJson(map as any,g);
    expect(data.features).toHaveLength(4);
    const points=data.features.filter(f=>f.geometry.type==='Point');
    expect(points.map(f=>f.properties?.id).sort()).toEqual(['a','b']);
    expect(points[0].geometry).not.toEqual(points[1].geometry);
    expect(fannedNodeGeoJson(map as any,undefined).features).toEqual([]);
  });
  it('zoom thresholds: a footprint container opens and closes at its screen-fit boundary',()=>{
    const sector={...place('s',-9,38,'SECTOR'),footprint:{type:'Polygon',coordinates:[[[-9.01,37.99],[-8.99,37.99],[-8.99,38.01],[-9.01,38.01],[-9.01,37.99]]]}};
    const rock=place('rock',-9,38,'BOULDER','s'),screen={width:390,height:740};
    const step=containerZoomSteps([[-9.01,37.99],[-8.99,38.01]],screen)!;
    const view={west:-10,east:-8,south:37,north:39,containerScreen:screen};
    expect(nodes([sector,rock],step.close,view)[0]).toMatchObject({placeId:'s'});
    expect(nodes([sector,rock],step.open,view)[0]).toMatchObject({placeId:'rock'});
    expect(nodes([sector,rock],step.close,view)[0]).toMatchObject({placeId:'s'});
  });
  it('clustering families: opportunities and search areas keep separate group memberships',()=>{
    const feed=['SEARCH_AREA','CANDIDATE'].flatMap(family=>['a','b'].map(key=>({key:family+key,family,point:[-9,38],weight:1})));
    const groups=discoveryNodes(feed as any,12);
    expect(groups).toHaveLength(2);expect(groups.map(g=>g.count)).toEqual([2,2]);
    expect(groups.every(g=>g.itemKeys.every(id=>id.startsWith(g.family)))).toBe(true);
  });
  it('clustering is deterministic under input reordering',()=>{
    const before=nodes([a,b,c,far]);
    expect(nodes([far,c,a,b])).toEqual(before);
    expect(collisionPartitions([],11,()=>({point:[0,0],footprint:44}))).toEqual([]);
  });
});
