import {describe,expect,it} from 'vitest';
import {buildMapNodesV1,isCountGroup,type HierarchyPlace} from '../src/map/hierarchy.js';
import {hierarchyFeatures} from '../src/map/hierarchy-features.js';
import {collisionPartitions,groupComposition,groupFace,markerFamily} from '../src/map/marker-collapse.js';

type Place=HierarchyPlace&{lifecycle:string};
const place=(id:string,kind:HierarchyPlace['kind'],lng:number,lat:number,parent:string|null=null):Place=>
  ({placeId:id,parentPlaceId:parent,name:id,kind,labelPoint:{coordinates:[lng,lat]},location:{coordinates:[lng,lat]},lifecycle:'DEVELOPMENT_ADVANCED'});
const appearance=()=>({priority:1,color:'#2f6b3a',iconId:'place'});

describe('one marker-collapse pass for every family (plans/marker-collapse-pipeline.md)',()=>{
  it('merges overlapping named regions at world zoom and parts them as the map zooms in',()=>{
    // Penha, Estrela and Sintra piled up at world zoom in both applications.
    const regions=[place('penha','REGION',-8.27,41.43),place('estrela','REGION',-7.6,40.32),place('sintra','REGION',-9.39,38.79)];
    const world=buildMapNodesV1(regions,2);
    expect(world).toHaveLength(1);expect(isCountGroup(world[0]!)).toBe(true);
    expect(world[0]).toMatchObject({immediateMemberCount:3,underlyingPlaceCount:3});
    expect(world[0]!.key).toBe('group:place:estrela:place:penha:place:sintra');
    const split=world[0]!.nextExpansionZoom!;
    expect(split).toBeGreaterThan(2);
    expect(buildMapNodesV1(regions,split).length).toBeGreaterThan(1);
    expect(buildMapNodesV1([...regions].reverse(),2)).toEqual(world);
  });
  it('groups nearby boulders, and keeps a lone named place a place',()=>{
    const rocks=[place('a','BOULDER',-9,38),place('b','BOULDER',-9.00001,38)];
    expect(buildMapNodesV1(rocks,14)[0]).toMatchObject({kind:'COUNT_GROUP',immediateMemberCount:2});
    expect(markerFamily('BOULDER')).toBe('PLACE');expect(markerFamily('PARKING')).toBeNull();
    expect(buildMapNodesV1([place('only','SECTOR',-9,38)],10)[0]).toMatchObject({kind:'PLACE',placeId:'only'});
  });
  it('rings a group by family and names it after its largest member; gyms and search areas stay out of place groups',()=>{
    const serra=place('Serra','REGION',-9,38),cove={...place('Cove','REGION',-9.001,38)},child=place('rock','BOULDER',-9.3,38.2,'Serra');
    const nodes=buildMapNodesV1([serra,cove,child],5);
    const group=nodes.find(isCountGroup)!;
    expect(groupComposition(group)).toEqual({PLACE:2,GYM:0,SEARCH_AREA:0,CANDIDATE:0});
    expect(groupFace(group)?.placeId).toBe('Serra');
    const feature=hierarchyFeatures([serra,cove,child],undefined,5,appearance).features.find(f=>f.properties?.nodeKind==='COUNT_GROUP')!;
    expect(feature.properties).toMatchObject({kind:'GROUP',count:2,name:'Serra +1',iconId:'rockexplorer-group:REGION:2:0:b0s0t0u24'});
    // The ring is the discipline mix of what the group holds (user, 2026-11-12): Serra's unclassified physical boulder remains unknown.
    // Step 1: a gym or a search area over a region's pin keeps its own marker.
    expect(buildMapNodesV1([serra,place('gym','CLIMBING_FACILITY',-9,38)],8).every(node=>node.kind==='PLACE')).toBe(true);
    expect(buildMapNodesV1([serra,place('search','SEARCH_AREA',-9,38)],8).every(node=>node.kind==='PLACE')).toBe(true);
  });
  it('opens a group at the first zoom where its members part or one opens as a container',()=>{
    const area=place('area','AREA',-9,38),sector=place('sector','SECTOR',-9.2,38,'area'),other=place('other','AREA',-9.0005,38);
    const group=buildMapNodesV1([area,sector,other],6).find(isCountGroup)!;
    const opening=buildMapNodesV1([area,sector],6).find(node=>node.kind==='PLACE'&&node.placeId==='area')!.nextExpansionZoom!;
    expect(group.nextExpansionZoom).toBeLessThanOrEqual(opening);
  });
  it('joins footprints that overlap and leaves apart those that do not, across the date line',()=>{
    const at=(p:{point:[number,number]})=>({point:p.point,footprint:44});
    expect(collisionPartitions([{point:[179.9999,0]},{point:[-179.9999,0]}],10,at)).toHaveLength(1);
    expect(collisionPartitions([{point:[0,0]},{point:[1,0]}],10,at)).toHaveLength(2);
  });
});
