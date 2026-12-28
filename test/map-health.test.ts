import {describe,it,expect,vi} from 'vitest';
import {MapHealth,installMapHealth,mapFailure,tileInViewport} from '../src/map/map-health.js';
const tile=(sourceId:string,x:number)=>({sourceId,tile:{tileID:{canonical:{z:10,x,y:3}}}});
describe('visible map failures',()=>{
 it('drops failures outside the current camera while keeping failures in view',()=>{
  const model=new MapHealth();for(const x of [0,1])model.fail({sourceId:'imagery',tile:{tileID:{canonical:{z:1,x,y:0}}},error:{status:503}});
  model.retain(new Set(['imagery']),{west:-10,east:-8,south:38,north:40});
  expect([...model.failures.keys()]).toEqual(['imagery:1/0/0']);
  model.retain(new Set(['imagery']),{west:20,east:21,south:-30,north:-29});expect(model.failures.size).toBe(0);
  expect(tileInViewport('2/0/1',{west:179,east:181,south:1,north:2})).toBe(true);
  expect(tileInViewport('2/0/1',{west:179,east:-179,south:1,north:2})).toBe(true);
 });
 it('does not turn normal coverage misses or camera cancellation into a map outage',()=>{
  for(const error of [{status:404},{status:204},{name:'AbortError'},{kind:'OFFLINE_MISS'},{message:'Request cancelled'}])expect(mapFailure({...tile('base',1),error})).toBeUndefined();
 });
 it('tracks independent tile failures and clears only the recovered tile',()=>{
  const model=new MapHealth();model.fail({...tile('base',1),error:{status:503}});model.fail({...tile('base',2),error:{status:503}});
  model.recovered({...tile('base',1),sourceDataType:'content'});expect([...model.failures.keys()]).toEqual(['base:10/2/3']);
  model.recovered({...tile('base',2),sourceDataType:'metadata'});expect(model.failures.size).toBe(1);
  model.retain(new Set(['imagery']));expect(model.failures.size).toBe(0);
 });
 it('accepts MapLibre tile completion without a source-wide content change',()=>{
  const model=new MapHealth();
  for(const x of [1,2])model.fail({...tile('base',x),error:{status:503}});
  const loaded={...tile('base',1).tile,state:'loaded'};
  model.recovered({sourceId:'other',tile:loaded});
  model.recovered({sourceId:'base',tile:{...loaded,state:'loading'}});
  model.recovered({sourceId:'base',tile:{...loaded,state:'errored'}});
  model.recovered({sourceId:'base',tile:{...loaded,aborted:true}});
  expect(model.failures.size).toBe(2);
  model.recovered({sourceId:'base',tile:loaded});
  expect([...model.failures.keys()]).toEqual(['base:10/2/3']);
 });
 it('keeps authentication failure distinct and bounds diagnostic memory',()=>{
  expect(mapFailure({...tile('base',1),error:{status:403}})?.kind).toBe('auth');const model=new MapHealth();
  for(let x=0;x<1000;x++)model.fail({...tile('base',x),error:{status:503}});expect(model.failures.size).toBe(64);
 });
 it('keeps reloading failed tiles quietly for about two minutes before showing the notice',()=>{
  vi.useFakeTimers();try{
   const handlers=new Map<string,(event:never)=>void>();const shown:unknown[]=[];let reloads=0,wholeSource=0;
   const element=(tag:string)=>({tag,hidden:false,textContent:'',className:'',type:'',setAttribute(){},append(){},addEventListener(){},removeEventListener(){},remove(){}});
   const root={ownerDocument:{createElement:element},append(child:{className?:string}){shown.push(child);}};
   const tile={state:'errored',tileID:{canonical:{z:1,x:0,y:0}}};
   const map={style:{tileManagers:{overlay:{_inViewTiles:{getAllIds:()=>['t1'],getTileById:()=>tile},_reloadTile(){reloads++;}}}},triggerRepaint(){},
    getContainer:()=>root,getZoom:()=>10,getBounds:()=>({getWest:()=>-180,getEast:()=>180,getSouth:()=>-85,getNorth:()=>85}),
    getSource:()=>({tiles:['t'],setTiles(){wholeSource++;}}),getStyle:()=>({layers:[{id:'a',source:'overlay'}]}),on:(name:string,handler:(event:never)=>void)=>handlers.set(name,handler),off(){}};
   installMapHealth(map as never,key=>key);const notice=shown[0] as {hidden:boolean};
   const fail=()=>{tile.state='errored';handlers.get('error')!({sourceId:'overlay',tile:{tileID:{canonical:{z:1,x:0,y:0}}},error:{status:503}} as never);vi.advanceTimersByTime(700);};
   for(const [index,seconds] of [3,8,15,30,60].entries()){
    fail();for(let n=0;n<10;n++)handlers.get('styledata')!(undefined as never);
    expect(notice.hidden).toBe(true);expect(reloads).toBe(index);
    vi.advanceTimersByTime(seconds*1000);expect(reloads).toBe(index+1);
   }
   fail();expect(notice.hidden).toBe(false);vi.advanceTimersByTime(60000);expect(reloads).toBe(6);
   // The healthy imagery stays: the whole source is never reloaded for a failed tile.
   expect(wholeSource).toBe(0);
  }finally{vi.useRealTimers();}
 });
 it('never retries for expired access',()=>{
  vi.useFakeTimers();try{
   const handlers=new Map<string,(event:never)=>void>();const shown:unknown[]=[];
   const element=()=>({hidden:false,textContent:'',className:'',type:'',setAttribute(){},append(){},addEventListener(){},removeEventListener(){},remove(){}});
   const map={getContainer:()=>({ownerDocument:{createElement:element},append(child:unknown){shown.push(child);}}),getZoom:()=>10,getBounds:()=>({getWest:()=>-180,getEast:()=>180,getSouth:()=>-85,getNorth:()=>85}),getSource:()=>undefined,getStyle:()=>({layers:[{id:'a',source:'o'}]}),on:(name:string,handler:(event:never)=>void)=>handlers.set(name,handler),off(){}};
   installMapHealth(map as never,key=>key);handlers.get('error')!({sourceId:'o',error:{status:403}} as never);vi.advanceTimersByTime(700);
   expect((shown[0] as {hidden:boolean}).hidden).toBe(false);
  }finally{vi.useRealTimers();}
 });
 it('does not serialize the map style for tile events while a failure is showing',()=>{
  vi.useFakeTimers();try{
   const handlers=new Map<string,(event:never)=>void>();let styleReads=0;const element=(tag:string)=>({tag,hidden:false,textContent:'',className:'',type:'',setAttribute(){},append(){},addEventListener(){},removeEventListener(){},remove(){}});
   const root={ownerDocument:{createElement:element},append(){}};
   const map={getContainer:()=>root,getZoom:()=>10,getBounds:()=>({getWest:()=>-180,getEast:()=>180,getSouth:()=>-85,getNorth:()=>85}),getSource:()=>undefined,
    getStyle:()=>{styleReads++;return {layers:[{id:'a',source:'base'}]};},on:(name:string,handler:(event:never)=>void)=>handlers.set(name,handler),off(){}};
   installMapHealth(map as never,key=>key);
   handlers.get('error')!({sourceId:'base',tile:{tileID:{canonical:{z:1,x:0,y:0}}},error:{status:503}} as never);vi.advanceTimersByTime(700);
   const after=styleReads;expect(after).toBe(1);
   for(let x=1;x<50;x++)handlers.get('sourcedata')!({sourceId:'base',sourceDataType:'content',tile:{tileID:{canonical:{z:10,x,y:3}}}} as never);
   vi.advanceTimersByTime(700);handlers.get('moveend')!(undefined as never);expect(styleReads).toBe(after);
   handlers.get('styledata')!(undefined as never);expect(styleReads).toBe(after+1);
  }finally{vi.useRealTimers();}
 });
});
it('names a slow orthophoto service, and auth comes first',async()=>{
 const {healthMessage}=await import('../src/map/map-health.js');
 const imagery={source:'rockdev-raster-ortofotos',tile:'9/1/1',kind:'temporary' as const},other={source:'rockdev-raster-x',tile:'9/1/1',kind:'temporary' as const};
 expect(healthMessage([imagery])).toContain('orthophoto');
 expect(healthMessage([imagery,other])).toContain('temporarily unavailable');
 expect(healthMessage([{...imagery,kind:'auth'},other])).toContain('Sign in');
});
it('keeps a failed tile out of the draw list while it reloads, and leaves the healthy tiles drawn',()=>{
 vi.useFakeTimers();try{
  // MapLibre 5 keeps the visible pyramid in _inViewTiles; an errored tile reloaded as "reloading" has no image
  // and aborts drawRaster (2026-11-12 flashing). It must reload as "loading", alone.
  const handlers=new Map<string,(event:never)=>void>(),failed={state:'errored',tileID:{canonical:{z:1,x:0,y:0}}},healthy={state:'loaded',tileID:{canonical:{z:1,x:1,y:0}}};
  const reloaded:[string,string,string][]=[];let wholeSource=0;
  const tiles:Record<string,typeof failed>={f:failed,h:healthy};
  const element=(tag:string)=>({tag,hidden:false,textContent:'',className:'',type:'',setAttribute(){},append(){},addEventListener(){},removeEventListener(){},remove(){}});
  const map={style:{tileManagers:{overlay:{_inViewTiles:{getAllIds:()=>Object.keys(tiles),getTileById:(id:string)=>tiles[id]},
    _reloadTile(id:string,state:string){reloaded.push([id,state,tiles[id]!.state]);}}}},triggerRepaint(){},
   getContainer:()=>({ownerDocument:{createElement:element},append(){}}),getZoom:()=>10,getBounds:()=>({getWest:()=>-180,getEast:()=>180,getSouth:()=>-85,getNorth:()=>85}),
   getSource:()=>({tiles:['t'],setTiles(){wholeSource++;}}),getStyle:()=>({layers:[{id:'a',source:'overlay'}]}),on:(name:string,handler:(event:never)=>void)=>handlers.set(name,handler),off(){}};
  installMapHealth(map as never,key=>key);
  handlers.get('error')!({sourceId:'overlay',tile:{tileID:{canonical:{z:1,x:0,y:0}}},error:{status:503}} as never);vi.advanceTimersByTime(3700);
  expect(reloaded).toEqual([['f','loading','loading']]);expect(healthy.state).toBe('loaded');expect(wholeSource).toBe(0);
 }finally{vi.useRealTimers();}
});

it('retires zoomed-away tiles even inside the new bounds and resets the retry delay',()=>{
 vi.useFakeTimers();try{
  const handlers=new Map<string,(event:never)=>void>();let notice:{hidden:boolean};
  const element=()=>({hidden:false,setAttribute(){},append(){},addEventListener(){},removeEventListener(){},remove(){}});
  const tile={state:'errored',tileID:{canonical:{z:12,x:1944,y:1560}}};
  const tiles=new Map([['first',tile]]);
  const retry=vi.fn();
  const map={style:{tileManagers:{base:{_inViewTiles:{getAllIds:()=>[...tiles.keys()],getTileById:(id:string)=>tiles.get(id)},_reloadTile:retry}}},
   getContainer:()=>({ownerDocument:{createElement:element},append(child:typeof notice){notice=child;}}),
   getZoom:()=>3,getBounds:()=>({getWest:()=>-65,getEast:()=>35,getSouth:()=>4,getNorth:()=>63}),
   getSource:()=>({tiles:['base']}),getStyle:()=>({layers:[{source:'base'}]}),
   on:(name:string,handler:(event:never)=>void)=>handlers.set(name,handler),off(){}};
  const release=installMapHealth(map as never,key=>key);
  const fail=()=>{tile.state='errored';handlers.get('error')!({sourceId:'base',tile,error:{status:503}} as never);vi.advanceTimersByTime(700);};
  fail();vi.advanceTimersByTime(3000);expect(retry).toHaveBeenCalledTimes(1);
  fail();tiles.clear();handlers.get('moveend')!(undefined as never);
  expect(vi.getTimerCount()).toBe(0);
  expect(notice!.hidden).toBe(true);
  tiles.set('second',tile);fail();vi.advanceTimersByTime(3000);
  expect(retry).toHaveBeenCalledTimes(2);
  fail();tile.state='loaded';handlers.get('sourcedata')!({sourceId:'base',tile} as never);
  vi.advanceTimersByTime(700);expect(vi.getTimerCount()).toBe(0);
  release();
 }finally{vi.useRealTimers();}
});
