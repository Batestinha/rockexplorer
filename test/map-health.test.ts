import {describe,it,expect} from 'vitest';
import {MapHealth,mapFailure,tileInViewport} from '../src/map/map-health.js';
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
 it('keeps authentication failure distinct and bounds diagnostic memory',()=>{
  expect(mapFailure({...tile('base',1),error:{status:403}})?.kind).toBe('auth');const model=new MapHealth();
  for(let x=0;x<1000;x++)model.fail({...tile('base',x),error:{status:503}});expect(model.failures.size).toBe(64);
 });
});
