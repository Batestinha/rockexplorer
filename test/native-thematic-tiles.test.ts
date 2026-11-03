import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {NativeThematicLayers,hatchPixels,overlayIsHatched} from '../src/map/native-thematic-layers.js';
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
 expect(f.paint.get(nextId+'-fill|fill-opacity')).toBeCloseTo(.7);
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
 const f=fixture();f.run(item('/t'));f.run(item('/t',.5));expect(f.sources.size).toBe(1);expect(f.paint.get([...f.sources.keys()][0]+'-fill|fill-opacity')).toBe(1);
});
it('stripes designation overlays and keeps classification solid, whatever else is on',()=>{
 const f=fixture(),icnf=item('/t');f.run(icnf);
 const [id]=[...f.sources.keys()];
 expect(f.paint.get(id+'-fill|fill-pattern')).toEqual(['concat','rockdev-native-hatch:','1:','#16856f']);expect(f.paint.get(id+'-fill|fill-opacity')).toBeCloseTo(.7);
 expect(f.paint.get(id+'-line|line-width')).toBe(2);
 f.thematic.update([icnf],0,()=>{},true);
 expect(f.paint.get(id+'-fill|fill-pattern')).toEqual(['concat','rockdev-native-hatch:','1:','#16856f']);
 expect(overlayIsHatched('land.ownership')).toBe(true);expect(overlayIsHatched('land.classification')).toBe(false);expect(overlayIsHatched('geology.rock-types')).toBe(false);
});
it('strengthens solid land classification only while other layers share the map',()=>{
 const f=fixture(),land={layer:{id:'land',displayReleaseId:'r',key:'land.classification',title:'Land',color:'#123456',tiles:'/l'},state:{id:'land',visible:true,opacity:.2},categories:[],rockTypes:[]} as never;
 f.run(land);const [id]=[...f.sources.keys()];
 expect(f.paint.get(id+'-fill|fill-pattern')).toBeUndefined();expect(f.paint.get(id+'-fill|fill-opacity')).toBe(.2);
 f.thematic.update([land],0,()=>{},true);
 expect(f.paint.get(id+'-fill|fill-pattern')).toBeUndefined();expect(f.paint.get(id+'-fill|fill-opacity')).toBe(.6);
});
it('draws seamless stripes that lean opposite ways',()=>{
 const a=hatchPixels('#16856f',0).data,b=hatchPixels('#16856f',1).data,alpha=(d:Uint8ClampedArray,x:number,y:number)=>d[(y*24+x)*4+3];
 expect(alpha(a,0,0)).toBe(alpha(a,23,23));expect(alpha(b,0,23)).toBe(alpha(b,23,0));
 expect(alpha(a,3,0)).toBe(255);expect(alpha(b,3,0)).toBe(255);expect(alpha(a,0,3)).toBe(0);
});
it('classifies rocks the same way as Rockdev',async()=>{
 const {classifyRockTypeUnit}=await import('../packages/geography-contracts/src/rockdev-rock-types.js');
 expect(classifyRockTypeUnit({name:'Ortognaisses graníticos',lithology:null})).toEqual(['gneiss']);
 expect(classifyRockTypeUnit({name:'Areias eólicas',lithology:null})).toEqual(['unclassified']);
});
it('draws parcels as outlines from zoom 13 and says so below it',()=>{
 const f=fixture(),parcels={layer:{id:'parcels',displayReleaseId:'r',key:'land.cadastre',title:'Registos',color:'#ffb703',tiles:'/c'},state:{id:'parcels',visible:true,opacity:.45},categories:[],rockTypes:[]} as never;
 f.run(parcels);const [id]=[...f.sources.keys()];
 expect((f.sources.get(id!) as unknown as {minzoom:number}).minzoom).toBe(13);expect(f.paint.get(id+'-fill|fill-pattern')).toBeUndefined();expect(f.paint.get(id+'-line|line-opacity')).toBeCloseTo(.99);
});
