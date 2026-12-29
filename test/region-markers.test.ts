import {describe,expect,it} from 'vitest';
import {branchOpenings,buildMapNodesV1,descendantAnchors,openMapContainerIds,type HierarchyPlace} from '../src/map/hierarchy.js';
import {hierarchyFeatures} from '../src/map/hierarchy-features.js';
import {placeSelection} from '../src/map/selection-camera.js';
const point:[number,number]=[-9.43822,38.89214];
function place(placeId:string,kind:HierarchyPlace['kind'],parentPlaceId:string|null,coordinates?:[number,number]):HierarchyPlace{
  return {placeId,name:placeId,kind,parentPlaceId,labelPoint:coordinates?{coordinates}:null};
}
const view={west:-11,south:36,east:-7,north:41,containerScreen:{width:1746,height:930}};
const branch=[place('r','REGION',null),place('a','AREA','r'),place('s','SECTOR','a'),place('b','BOULDER','s',point)];
const labels=(places:HierarchyPlace[],zoom:number)=>buildMapNodesV1(places,zoom,view).map(n=>n.kind==='PLACE'?n.placeId:n.key);
describe('display-only climbing hierarchy',()=>{
  it('Casal Pianos regression: point-only child at the regional scale, then the area, then the sector',()=>{
    const places=[branch[0]!,place('a','AREA','r',point),place('s','SECTOR','a',point)];
    const original=structuredClone(places);
    expect(buildMapNodesV1(places,9,view)).toMatchObject([{placeId:'r',point,displayAnchorId:'a'}]);
    expect(labels(places,13)).toEqual(['a']);
    expect(labels(places,15)).toEqual(['s']);
    expect(placeSelection(places[0]!)).toBeUndefined();
    expect(places).toEqual(original);
    const features=hierarchyFeatures(places.map(p=>({...p,lifecycle:'SCOUTED'})),undefined,9,()=>({priority:1,color:'red',iconId:'x'}),undefined,view);
    expect(features.features[0]?.properties).toMatchObject({id:'r',kind:'REGION',displayAnchorId:'a',veryRough:true});
  });
  it('reaches a distant rock through every unlocated parent, forwards and backwards',()=>{
    for(const z of [8,13,15,18,15,13,8]){
      expect(labels(branch,z)).toEqual([z===8?'r':z===13?'a':z===15?'s':'b']);
      expect(openMapContainerIds(branch,z,undefined,view).size).toBe([8,13,15,18].indexOf(z));
    }
    expect(labels(branch.slice(0,3),9)).toEqual([]);
  });
  it('preserves actual positions and is independent of page order and camera',()=>{
    const near=place('first','AREA','r',[-8,39]),far=place('second','AREA','r',point);
    for(const list of [[...branch,near,far],[far,near,...branch].reverse()]){
      expect(descendantAnchors(list).get('r')?.id).toBe('first');
      expect(buildMapNodesV1(list,8,{...view,east:-9})).toMatchObject([{placeId:'r',point:[-8,39]}]);
    }
    const located=[place('r','REGION',null,[-10,40]),near];
    expect(descendantAnchors(located).has('r')).toBe(false);
    expect(buildMapNodesV1(located,9,view)[0]?.point).toEqual([-10,40]);
  });
  it('keeps large branches visible at the transition out of the geographic overview',()=>{
    const openingBounds:[[number,number],[number,number]]=[[-16,31],[-4,46]];
    const places=branch.map(p=>({...p,openingBounds}));
    expect([8,8.25,8.5,8.75].map(z=>labels(places,z))).toEqual([['r'],['a'],['s'],['b']]);
  });
  it('does not open collocated levels in a single camera step',()=>{
    const openingBounds:[[number,number],[number,number]]=[[-9.45,38.89],[-9.43,38.9]];
    const places=branch.map(p=>({...p,openingBounds}));
    const levels=branchOpenings(places,view);
    for(const [id,next] of [['r','a'],['a','s'],['s','b']] as const){
      const z=levels.get(id)!;
      expect(labels(places,z-.25)).toEqual([id]);
      expect(labels(places,z)).toEqual([next]);
    }
  });
});
