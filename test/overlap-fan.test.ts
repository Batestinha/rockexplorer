import {describe,expect,it} from 'vitest';
import {fannedNodeGeoJson,localizeMapControls} from '../src/map/overlap-fan.js';
import type {MapNodeV1} from '../src/map/hierarchy.js';
const map={project:()=>({x:200,y:200}),unproject:([x,y]:[number,number])=>({lng:x/100,lat:y/100}),getCanvas:()=>({clientWidth:400,clientHeight:400})};
describe('overlap fan',()=>{
  it('fans the members of a count group around its marker with leaders back to their positions',()=>{
    const node={kind:'COUNT_GROUP',point:[-9,38],children:[{placeId:'a',name:'A',kind:'BOULDER',point:[-9,38]},{placeId:'b',name:'B',kind:'SECTOR',point:[-9.001,38]}]} as unknown as MapNodeV1;
    const data=fannedNodeGeoJson(map,node);
    expect(data.features).toHaveLength(4);
    expect(data.features.filter(f=>f.properties?.kind==='point').map(f=>f.properties?.label)).toEqual(['B','S']);
    expect(data.features[0]!.geometry.type).toBe('LineString');
    expect(fannedNodeGeoJson(map,{...node,kind:'PLACE'} as MapNodeV1).features).toEqual([]);
    expect(fannedNodeGeoJson(map,undefined).features).toEqual([]);
  });
  it('labels the zoom and compass controls through the explorer language',()=>{
    const element=()=>{const attributes=new Map<string,string>();return {attributes,setAttribute:(k:string,v:string)=>attributes.set(k,v)};};
    const zoom=element(),canvas=element();
    const root={querySelectorAll:(selector:string)=>selector==='.maplibregl-ctrl-zoom-in'?[zoom]:selector==='.maplibregl-canvas'?[canvas]:[]} as unknown as HTMLElement;
    localizeMapControls(root,key=>key==='Zoom in'?'Aproximar':key);
    expect(zoom.attributes.get('aria-label')).toBe('Aproximar');expect(canvas.attributes.get('title')).toBe('Map');
  });
});
