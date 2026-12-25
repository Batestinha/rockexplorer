import {afterEach,describe,expect,it,vi} from 'vitest';
import {ClimbingStore} from '../src/store.js';

const human='0b0e7c1e-0000-4000-8000-000000000001';
/** A store over a scripted change log; builds are held until released. */
function harness(){
  const log:{sequence:number;at:number;actor:string}[]=[{sequence:1,at:Date.now(),actor:'service:import'}];
  const head=()=>log.at(-1)!;
  const pool={query:async(sql:string,args?:string[])=>{
    if(sql.includes('quiet_ms'))return {rows:[{sequence:String(head().sequence),quiet_ms:Date.now()-head().at}]};
    if(sql.includes('EXISTS'))return {rows:[{human:log.some(c=>c.sequence>Number(args![0])&&c.sequence<=Number(args![1])&&!c.actor.startsWith('service:'))}]};
    return {rows:[{sequence:String(head().sequence)}]};
  }};
  const store=new ClimbingStore(pool as never),builds:{release:()=>void;fail:()=>void}[]=[];
  (store as unknown as {buildExplorer:()=>Promise<unknown>}).buildExplorer=()=>new Promise((resolve,reject)=>{
    const sequence=String(head().sequence);
    builds.push({release:()=>resolve({sequence,value:'index@'+sequence}),fail:()=>reject(Error('database gone'))});
  });
  const change=(actor='service:import')=>log.push({sequence:head().sequence+1,at:Date.now(),actor});
  const read=()=>store.explorer(['PUBLIC'] as never) as unknown as Promise<string>;
  const settle=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
  return {store,builds,change,read,settle};
}
describe('keeping explorer snapshots current',()=>{
  afterEach(()=>vi.useRealTimers());
  const start=async()=>{
    vi.useFakeTimers();const h=harness(),first=h.read();await h.settle();h.builds[0]!.release();
    expect(await first).toBe('index@1');return h;
  };
  it('builds nothing before anyone asked, or when nothing changed',async()=>{
    vi.useFakeTimers();expect(await harness().store.refreshExplorer()).toBe(false);
    const h=await start();vi.advanceTimersByTime(60_000);
    expect(await h.store.refreshExplorer()).toBe(false);expect(h.builds).toHaveLength(1);
  });
  it('rebuilds after a quiet moment, so the next reader does not wait even after two minutes',async()=>{
    const h=await start();vi.advanceTimersByTime(11*60_000);h.change();
    expect(await h.store.refreshExplorer()).toBe(false);
    vi.advanceTimersByTime(15_000);
    const refreshed=h.store.refreshExplorer();await h.settle();h.builds[1]!.release();
    expect(await refreshed).toBe(true);
    vi.advanceTimersByTime(3_600_000);
    expect(await h.read()).toBe('index@2');expect(h.builds).toHaveLength(2);
  });
  it('keeps serving the previous snapshot during the rebuild of a service change',async()=>{
    const h=await start();h.change();vi.advanceTimersByTime(20_000);
    const refreshed=h.store.refreshExplorer();await h.settle();
    expect(await h.read()).toBe('index@1');
    h.builds[1]!.release();await refreshed;expect(await h.read()).toBe('index@2');
  });
  it("shows a person's edit at once, joining a rebuild that already has it",async()=>{
    const h=await start();h.change(human);vi.advanceTimersByTime(20_000);
    const refreshed=h.store.refreshExplorer();await h.settle();
    const read=h.read();await h.settle();h.builds[1]!.release();await refreshed;
    expect(await read).toBe('index@2');expect(h.builds).toHaveLength(2);
  });
  it("does not serve a rebuild that missed a person's edit",async()=>{
    const h=await start();h.change();vi.advanceTimersByTime(20_000);
    const refreshed=h.store.refreshExplorer();await h.settle();
    h.change(human);const read=h.read();await h.settle();
    h.builds[1]!.release();await refreshed;await h.settle();
    expect(h.builds).toHaveLength(3);h.builds[2]!.release();
    expect(await read).toBe('index@3');
  });
  it('during a long import refreshes only an audience in use, before its snapshot is too old to serve',async()=>{
    const h=await start();vi.advanceTimersByTime(79_000);h.change();
    expect(await h.store.refreshExplorer()).toBe(false);
    vi.advanceTimersByTime(1_000);h.change();
    const refreshed=h.store.refreshExplorer();await h.settle();h.builds[1]!.release();expect(await refreshed).toBe(true);
    vi.advanceTimersByTime(11*60_000);h.change();
    expect(await h.store.refreshExplorer()).toBe(false);
  });
  it('a failed rebuild leaves readers to the ordinary path',async()=>{
    const h=await start();h.change(human);vi.advanceTimersByTime(20_000);
    const refreshed=h.store.refreshExplorer().catch(error=>(error as Error).message);await h.settle();
    const read=h.read();await h.settle();h.builds[1]!.fail();
    expect(await refreshed).toBe('database gone');await h.settle();
    h.builds[2]!.release();expect(await read).toBe('index@2');
  });
});
