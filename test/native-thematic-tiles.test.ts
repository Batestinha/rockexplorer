import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {NativeThematicLayers} from '../src/map/native-thematic-layers.js';
beforeEach(()=>{vi.useFakeTimers();});afterEach(()=>{vi.useRealTimers();});
const item=(tiles:string,opacity=.2)=>({layer:{id:'icnf',displayReleaseId:'r',key:'icnf.composite',title:'ICNF',color:'#16856f',tiles},state:{id:'icnf',visible:true,opacity},categories:[],rockTypes:[]}) as never;
function fixture(){
 const sources=new Map<string,{tiles:string[]}>(),layers=new Map<string,Record<string,unknown>>(),paint=new Map<string,unknown>();let loaded=false;
 const map={on(){},off(){},getStyle:()=>({layers:[]}),getSource:(id:string)=>sources.get(id),getLayer:(id:string)=>layers.get(id),hasImage:()=>false,isSourceLoaded:()=>loaded,querySourceFeatures:()=>[],
  addSource:(id:string,spec:{tiles:string[]})=>{sources.set(id,spec);},addLayer:(l:{id:string})=>layers.set(l.id,l),removeLayer:(id:string)=>layers.delete(id),removeSource:(id:string)=>sources.delete(id),
  setFilter(){},moveLayer(){},setPaintProperty:(id:string,k:string,v:unknown)=>paint.set(id+'|'+k,v)};
 const thematic=new NativeThematicLayers(map as never,'https://x',l=>(l as {tiles:string}).tiles);
 return {sources,paint,thematic,run:(...items:never[])=>thematic.update(items,0,()=>{}),load:(v:boolean)=>{loaded=v;},settle:()=>vi.advanceTimersByTime(200)};
}
const urls=(f:ReturnType<typeof fixture>)=>[...f.sources.values()].map(s=>s.tiles[0]);
it('keeps the old overlay drawn until the new datasets have loaded, then swaps',()=>{
 const f=fixture();f.run(item('/t?sources=a'));f.load(true);f.settle();f.load(false);
 f.run(item('/t?sources=a,b'));
 expect(urls(f)).toEqual(['https://x/t?sources=a','https://x/t?sources=a,b']);
 const [oldId,nextId]=[...f.sources.keys()];
 expect(f.paint.get(nextId+'-fill|fill-opacity')).toBe(0);
 f.settle();expect(f.sources.size).toBe(2);
 f.load(true);f.thematic['scheduleReport']();f.settle();
 expect(urls(f)).toEqual(['https://x/t?sources=a,b']);expect(f.sources.has(oldId!)).toBe(false);
 expect(f.paint.get(nextId+'-fill|fill-opacity')).toBe(.2);
});
it('drops a replacement that is overtaken, keeping what is on screen',()=>{
 const f=fixture();f.run(item('/t?sources=a'));f.load(true);f.settle();f.load(false);
 f.run(item('/t?sources=a,b'));f.run(item('/t?sources=a,b,c'));
 expect(urls(f)).toEqual(['https://x/t?sources=a','https://x/t?sources=a,b,c']);
 f.load(true);f.thematic['scheduleReport']();f.settle();expect(urls(f)).toEqual(['https://x/t?sources=a,b,c']);
});
it('goes straight back when the selection returns to what is on screen',()=>{
 const f=fixture();f.run(item('/t?sources=a'));f.load(true);f.settle();f.load(false);
 f.run(item('/t?sources=a,b'));f.run(item('/t?sources=a'));
 expect(urls(f)).toEqual(['https://x/t?sources=a']);f.load(true);f.thematic['scheduleReport']();f.settle();expect(urls(f)).toEqual(['https://x/t?sources=a']);
});
it('removes the overlay at once when no datasets are chosen',()=>{
 const f=fixture();f.run(item('/t?sources=a'));f.run();expect(f.sources.size).toBe(0);
});
it('keeps one source when only styling changes',()=>{
 const f=fixture();f.run(item('/t'));f.run(item('/t',.5));expect(f.sources.size).toBe(1);expect(f.paint.get([...f.sources.keys()][0]+'-fill|fill-opacity')).toBe(.5);
});
