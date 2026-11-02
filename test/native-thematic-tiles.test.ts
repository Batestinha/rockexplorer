import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {NativeThematicLayers,hatchPixels,hatchedOverlays} from '../src/map/native-thematic-layers.js';
import {geologyUnitColor} from '../src/map/rock-type-pattern.js';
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
it('hatches overlays above another area overlay or the geological map, leaving the lowest solid',()=>{
 const f=fixture(),ownership={layer:{id:'own',displayReleaseId:'r',key:'land.ownership',title:'Own',color:'#123456',tiles:'/o'},state:{id:'own',visible:true,opacity:.2},categories:[],rockTypes:[]} as never;
 const icnf=item('/t');f.run(icnf);
 const [id]=[...f.sources.keys()];
 expect(f.paint.get(id+'-fill|fill-pattern')).toBeUndefined();expect(f.paint.get(id+'-fill|fill-opacity')).toBe(.2);
 f.thematic.update([icnf],0,()=>{},true);
 expect(f.paint.get(id+'-fill|fill-pattern')).toEqual(['concat','rockdev-native-hatch:','1:','#16856f']);expect(f.paint.get(id+'-fill|fill-opacity')).toBeCloseTo(.7);
 f.thematic.update([icnf],0,()=>{},false);
 expect(f.paint.get(id+'-fill|fill-pattern')).toBeUndefined();
 expect([...hatchedOverlays([ownership,icnf],false)]).toEqual(['icnf']);
});
it('draws seamless stripes that lean opposite ways',()=>{
 const a=hatchPixels('#16856f',0).data,b=hatchPixels('#16856f',1).data,alpha=(d:Uint8ClampedArray,x:number,y:number)=>d[(y*24+x)*4+3];
 expect(alpha(a,0,0)).toBe(alpha(a,23,23));expect(alpha(b,0,23)).toBe(alpha(b,23,0));
 expect(alpha(a,3,0)).toBe(255);expect(alpha(b,3,0)).toBe(255);expect(alpha(a,0,3)).toBe(0);
});
it('colours a geological unit by its first rock type, whatever map scale it came from',()=>{
 expect(geologyUnitColor(',granite,schist,')).toBe(geologyUnitColor(',granite,'));expect(geologyUnitColor(',granite,')).not.toBe('#969b99');
 expect(geologyUnitColor('')).toBe('#969b99');
});
it('classifies rocks the same way as Rockdev',async()=>{
 const {classifyRockTypeUnit}=await import('../packages/geography-contracts/src/rockdev-rock-types.js');
 expect(classifyRockTypeUnit({name:'Ortognaisses graníticos',lithology:null})).toEqual(['gneiss']);
 expect(classifyRockTypeUnit({name:'Areias eólicas',lithology:null})).toEqual(['unclassified']);
});
