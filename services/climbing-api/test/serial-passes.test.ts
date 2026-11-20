import {describe,it,expect} from 'vitest';
import {ClimbingStore} from '../src/store.js';

// 11-20: the owner API peaked at 1.39 GB of its 1.5 GiB limit with the host's swap full. Every owner pass loads the whole
// graph; on independent timers they stacked their graphs. They now run one at a time, and a failed pass never blocks the next.
function fakePool(){
  let open=0,peak=0,graphReads=0;
  const client={release:()=>{open--;},query:async(sql:string)=>{
    if(/^SELECT state FROM climbing\.records/u.test(sql)){graphReads++;await new Promise(r=>setTimeout(r,30));return {rows:[]};}
    if(sql.includes('pg_column_size'))return {rows:[{count:0,bytes:'0'}]};
    if(sql.includes('max(sequence)'))return {rows:[{through:'0'}]};
    return {rows:[]};
  }};
  const pool={connect:async()=>{open++;peak=Math.max(peak,open);return client;},query:client.query};
  return {pool,peak:()=>peak,graphReads:()=>graphReads};
}
describe('owner passes that load the whole graph run one at a time',()=>{
  it('never holds two pass graphs at once, whatever their timers do',async()=>{
    const f=fakePool(),store=new ClimbingStore(f.pool as never);
    await Promise.all([store.approachTerminals(undefined,{apply:false}),store.approachDerivations(undefined,{apply:false}),
      store.approachTerminals(undefined,{apply:false}),store.approachDerivations(undefined,{apply:false})]);
    expect(f.graphReads()).toBe(4);expect(f.peak()).toBe(1);
  });
  it('lets the next pass run after one fails',async()=>{
    const f=fakePool(),store=new ClimbingStore(f.pool as never);let calls=0;
    const original=f.pool.connect;f.pool.connect=async()=>{if(calls++===0)throw Error('database unavailable');return original();};
    const [failed,next]=await Promise.allSettled([store.approachTerminals(undefined,{apply:false}),store.approachDerivations(undefined,{apply:false})]);
    expect(failed.status).toBe('rejected');expect(next.status).toBe('fulfilled');
  });
});
