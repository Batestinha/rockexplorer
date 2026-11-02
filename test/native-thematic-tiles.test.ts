import {expect,it,vi} from 'vitest';
import {NativeThematicLayers} from '../src/map/native-thematic-layers.js';
const layer=(tiles:string)=>({id:'icnf',key:'icnf.composite',title:'ICNF',color:'#16856f',tiles}) as never;
const item=(tiles:string)=>({layer:layer(tiles),state:{id:'icnf',visible:true,opacity:.2},categories:[],rockTypes:[]}) as never;
function fixture(){
 const sources=new Map<string,{tiles:string[];setTiles:(t:string[])=>void}>(),layers=new Map<string,unknown>();
 const map={on(){},off(){},getStyle:()=>({layers:[]}),getSource:(id:string)=>sources.get(id),getLayer:(id:string)=>layers.get(id),hasImage:()=>false,isSourceLoaded:()=>true,querySourceFeatures:()=>[],
  addSource:(id:string,spec:{tiles:string[]})=>{const s={tiles:spec.tiles,setTiles:vi.fn((t:string[])=>{s.tiles=t;})};sources.set(id,s);},addLayer:(l:{id:string})=>layers.set(l.id,l),removeLayer:(id:string)=>layers.delete(id),removeSource:(id:string)=>sources.delete(id),
  setFilter(){},setPaintProperty(){},moveLayer(){}};
 return {map,sources,thematic:new NativeThematicLayers(map as never,'https://x',l=>(l as {tiles:string}).tiles)};
}
it('points the existing source at new tiles when the chosen datasets change',()=>{
 const f=fixture(),run=(items:never[],retry:number)=>f.thematic.update(items,retry,()=>{});
 run([item('/t?sources=a')],0);const source=[...f.sources.values()][0]!;expect(source.tiles).toEqual(['https://x/t?sources=a']);
 run([item('/t?sources=a,b')],0);expect(source.setTiles).toHaveBeenCalledTimes(1);expect(source.tiles).toEqual(['https://x/t?sources=a,b']);
 expect([...f.sources.values()][0]).toBe(source);
});
it('leaves tiles alone when only styling changes',()=>{
 const f=fixture(),run=(items:never[],retry:number)=>f.thematic.update(items,retry,()=>{});
 run([item('/t')],0);const source=[...f.sources.values()][0]!;
 run([{...(item('/t') as object),state:{id:'icnf',visible:true,opacity:.5}} as never],0);expect(source.setTiles).not.toHaveBeenCalled();
});
