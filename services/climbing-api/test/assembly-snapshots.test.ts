import {describe,it,expect,vi} from 'vitest';
import {AssemblySnapshots} from '../src/assembly-snapshots.js';

function store(epoch='5'){
  const state={epoch,bodyEpoch:undefined as string|undefined};
  const value={
    snapshotEpoch:vi.fn(async()=>state.epoch),
    assemblySnapshotWithEpoch:vi.fn(async(sourceId:string)=>({epoch:state.bodyEpoch??state.epoch,snapshot:{sourceId,records:[],epochSeen:state.bodyEpoch??state.epoch}})),
  };
  return {state,value};
}

describe('conditional assembly snapshots',()=>{
  it("gives a client without If-None-Match today's full body, with its tag",async()=>{
    const s=store(),snapshots=new AssemblySnapshots(s.value as never,'commit-a');
    const result=await snapshots.get('source');
    expect(result).toMatchObject({status:200});
    expect(JSON.parse((result as {body:string}).body)).toEqual({sourceId:'source',records:[],epochSeen:'5'});
    expect(result.etag).toMatch(/^"as1-[0-9a-f]{32}"$/u);
  });
  it('answers the current tag with 304 without loading or assembling anything',async()=>{
    const s=store(),snapshots=new AssemblySnapshots(s.value as never,'commit-a');
    const first=await snapshots.get('source');
    s.value.assemblySnapshotWithEpoch.mockClear();
    const again=await snapshots.get('source',first.etag);
    expect(again).toEqual({status:304,etag:first.etag});
    expect(s.value.assemblySnapshotWithEpoch).not.toHaveBeenCalled();
    // Weak and listed validators match too.
    expect((await snapshots.get('source','"other", W/'+first.etag)).status).toBe(304);
    expect((await snapshots.get('source',['"other"',first.etag])).status).toBe(304);
    expect(snapshots.metrics()).toMatchObject({notModified:3,assembled:1});
  });
  it('keeps the tag stable without a write and moves it with every write, serving repeats from the memo',async()=>{
    const s=store(),snapshots=new AssemblySnapshots(s.value as never,'commit-a');
    const a=await snapshots.get('source'),b=await snapshots.get('source');
    expect(b).toEqual(a);expect(s.value.assemblySnapshotWithEpoch).toHaveBeenCalledTimes(1);expect(snapshots.metrics().memoHits).toBe(1);
    s.state.epoch='6';
    const c=await snapshots.get('source',a.etag);
    expect(c.status).toBe(200);expect(c.etag).not.toBe(a.etag);expect(s.value.assemblySnapshotWithEpoch).toHaveBeenCalledTimes(2);
  });
  it("returns the body's own tag when a write lands between the check and the assembly",async()=>{
    const s=store(),snapshots=new AssemblySnapshots(s.value as never,'commit-a');
    s.state.bodyEpoch='6';
    const result=await snapshots.get('source');
    expect(result.etag).toBe(snapshots.tag('source','6'));expect(result.etag).not.toBe(snapshots.tag('source','5'));
    // A client holding the body's tag is not told "not modified" while the epoch still reads 5.
    s.state.bodyEpoch=undefined;
    expect((await snapshots.get('source',result.etag)).status).toBe(200);
  });
  it('invalidates every tag when the running code changes, even for the same data',async()=>{
    const s=store();
    const before=await new AssemblySnapshots(s.value as never,'commit-a').get('source');
    const after=new AssemblySnapshots(s.value as never,'commit-b');
    expect((await after.get('source',before.etag)).status).toBe(200);
    expect(after.tag('source','5')).not.toBe(before.etag);
  });
  it('bounds the memo by entries and bytes',async()=>{
    const s=store(),snapshots=new AssemblySnapshots(s.value as never,'commit-a',{entries:2,bytes:200});
    for(const id of ['a','b','c'])await snapshots.get(id);
    expect(snapshots.metrics()).toMatchObject({memoEntries:2});
    await snapshots.get('a');expect(s.value.assemblySnapshotWithEpoch).toHaveBeenCalledTimes(4);
    s.value.assemblySnapshotWithEpoch.mockResolvedValueOnce({epoch:'5',snapshot:{big:'x'.repeat(500)}} as never);
    await snapshots.get('huge');expect(snapshots.metrics().memoBytes).toBeLessThanOrEqual(200);
  });
});
