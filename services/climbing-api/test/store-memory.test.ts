import {describe,it,expect,vi} from 'vitest';
import type {Pool,PoolClient} from 'pg';
import {ClimbingStore} from '../src/store.js';
const deferred=<T>()=>{let resolve!:(value:T)=>void,reject!:(reason:Error)=>void;
  const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
type Build={sequence:string;value:{revision:string}};
describe('bounded owner snapshots',()=>{
  it('waits for an old build and rechecks a newer human visibility epoch before answering',async()=>{
    let sequence='1';const first=deferred<Build>();
    const pool={query:vi.fn(async(sql:string)=>({rows:[sql.includes('SELECT EXISTS')?{human:true}:{sequence}]}))};
    const store=new ClimbingStore(pool as unknown as Pool);
    const build=vi.spyOn(store as unknown as {buildExplorer:()=>Promise<Build>},'buildExplorer')
      .mockImplementationOnce(()=>first.promise).mockImplementation(async()=>({sequence,value:{revision:sequence}}));
    const old=store.explorer(['PUBLIC']);await vi.waitFor(()=>expect(build).toHaveBeenCalledTimes(1));
    sequence='2';const fresh=store.explorer(['PUBLIC']);
    await vi.waitFor(()=>expect(pool.query).toHaveBeenCalledTimes(2));expect(build).toHaveBeenCalledTimes(1);
    first.resolve({sequence:'1',value:{revision:'1'}});
    expect((await old).revision).toBe('1');expect((await fresh).revision).toBe('2');
    expect(build).toHaveBeenCalledTimes(2);expect(pool.query.mock.calls.some(([sql])=>sql.includes('SELECT EXISTS'))).toBe(true);
  });
  it('serializes different audience builds without sharing their data and releases the queue after failure',async()=>{
    const first=deferred<Build>(),pool={query:vi.fn(async()=>({rows:[{sequence:'1'}]}))};
    const store=new ClimbingStore(pool as unknown as Pool);
    const build=vi.spyOn(store as unknown as {buildExplorer:(scope:readonly string[])=>Promise<Build>},'buildExplorer')
      .mockImplementationOnce(()=>first.promise).mockImplementation(async scope=>({sequence:'1',value:{revision:scope.join(',')}}));
    const publicRead=store.explorer(['PUBLIC']);const rejected=expect(publicRead).rejects.toThrow('snapshot failed');
    await vi.waitFor(()=>expect(build).toHaveBeenCalledTimes(1));
    const privateRead=store.explorer(['PRIVATE']);await vi.waitFor(()=>expect(pool.query).toHaveBeenCalledTimes(2));
    expect(build).toHaveBeenCalledTimes(1);first.reject(Error('snapshot failed'));await rejected;
    expect((await privateRead).revision).toBe('PRIVATE');expect((await store.explorer(['PUBLIC'])).revision).toBe('PUBLIC');
    expect(build).toHaveBeenCalledTimes(3);
  });
  it('retains the existing record bound and rejects a snapshot from a different transaction client',async()=>{
    const store=new ClimbingStore({} as Pool),client={query:vi.fn(async()=>({rows:[{count:50001,bytes:'1'}]}))} as unknown as PoolClient;
    await expect(store.sourceSnapshot(client)).rejects.toThrow('Climbing graph exceeds its transaction bound');
    expect(client.query).toHaveBeenCalledTimes(1);
    await expect(store.projectSources(client,{id:'test',decisionId:'test'},'test',[],
      {client:{} as PoolClient,states:new Map(),aliases:new Map()})).rejects.toThrow('another transaction client');
    expect(client.query).toHaveBeenCalledTimes(1);
  });
});
