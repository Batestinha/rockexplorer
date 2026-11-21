import {describe,it,expect} from 'vitest';
import {backgroundSpeed,MIN_POLL_GAP_MS,readBackgroundWork} from '../src/BackgroundWork.js';
import {portuguese} from '../src/portuguese.js';

const work=(state:'interactive'|'idle'|'unknown',backgroundCpuQuotaPercent:number|null,running:number)=>
  ({interactive:{state,since:null,backgroundCpuQuotaPercent},counts:{running,waiting:0,attention:0}});

describe('background work speed in the header chip',()=>{
  it('says held back only while the host actually caps the background lane',()=>{
    expect(backgroundSpeed(work('interactive',100,2))).toBe('held');
    // Since 2026-11-10 presence alone does not slow anything down: someone browsing is not "held back".
    expect(backgroundSpeed(work('interactive',null,2))).toBe('full');
    expect(backgroundSpeed(work('idle',null,3))).toBe('full');
  });
  it('says nothing about speed with no work running or an unreadable guard',()=>{
    expect(backgroundSpeed(work('interactive',null,0))).toBeNull();
    expect(backgroundSpeed(work('unknown',null,4))).toBeNull();
    expect(backgroundSpeed(work('idle',100,0))).toBe('held');
  });
  it('has both labels in Portuguese',()=>{
    expect(portuguese['Held back so the apps stay responsive']).toBe('Contido para as aplicações responderem');
    expect(portuguese['Running at full speed']).toBe('A correr à velocidade máxima');
    expect(portuguese['Held back while the apps are in use']).toBeUndefined();
  });
});

// 11-21: RockDB sent two background-work reads 13-51 ms apart on every page load (its header remounted the chip).
describe('one background-work read per address at a time',()=>{
  const body={schemaVersion:'topomare.background-work.v1',observedAt:'2026-11-21T09:07:01.000Z',interactive:{state:'idle',since:null,backgroundCpuQuotaPercent:null},
    counts:{running:1,waiting:0,attention:0},tasks:[]};
  const counting=(status=200,payload:unknown=body)=>{let calls=0;const fetchImpl=(async()=>{calls++;return new Response(JSON.stringify(payload),{status});}) as typeof fetch;
    return {fetchImpl,calls:()=>calls};};
  it('a remount or a second chip within the gap reuses the read, in flight or done; a later poll reads again',async()=>{
    const f=counting(),url='/platform-api/v1/background-work?source=catalog';
    const [a,b]=await Promise.all([readBackgroundWork(url,f.fetchImpl,1000),readBackgroundWork(url,f.fetchImpl,1029)]);
    expect(f.calls()).toBe(1);expect(a).toBe(b);
    await readBackgroundWork(url,f.fetchImpl,1000+MIN_POLL_GAP_MS-1);expect(f.calls()).toBe(1);
    await readBackgroundWork(url,f.fetchImpl,1000+MIN_POLL_GAP_MS);expect(f.calls()).toBe(2);
    // Another source is another address.
    await readBackgroundWork('/platform-api/v1/background-work?source=rockdev',f.fetchImpl,1000+MIN_POLL_GAP_MS);expect(f.calls()).toBe(3);
  });
  it('reports a refusal, an error and an unreadable body without throwing',async()=>{
    expect(await readBackgroundWork('/x',counting(403).fetchImpl,0)).toEqual({status:403,unreadable:false});
    expect(await readBackgroundWork('/x',counting(503).fetchImpl,0)).toEqual({status:503,unreadable:true});
    expect(await readBackgroundWork('/x',counting(200,{nope:true}).fetchImpl,0)).toEqual({status:200,unreadable:true});
    const failing=(async()=>{throw Error('offline');}) as unknown as typeof fetch;
    expect(await readBackgroundWork('/x',failing,0)).toEqual({status:0,unreadable:true});
    expect((await readBackgroundWork('/x',counting().fetchImpl,0)).work?.counts.running).toBe(1);
  });
});
