import {describe,it,expect} from 'vitest';
import {ByteBudgetCache} from '../src/byte-cache.js';
import {assemblySnapshotTag,SNAPSHOT_FLAGS} from '../src/snapshot-tag.js';

describe('the shared response byte budget',()=>{
  it('evicts the least recently used entries across kinds until the bytes fit, and skips an entry over its own bound',()=>{
    const cache=new ByteBudgetCache(100,40),v=(n:number)=>'x'.repeat(n);
    expect(cache.set('editor:a:1',v(30))).toBe(true);expect(cache.set('snapshot:s:t',v(30))).toBe(true);expect(cache.set('workspace:a',v(30))).toBe(true);
    expect(cache.get('editor:a:1')).toBe(v(30));          // now the most recent
    expect(cache.set('editor:a:2',v(30))).toBe(true);     // 120 > 100: the snapshot (least recent) goes
    expect(cache.get('snapshot:s:t')).toBeUndefined();expect(cache.stats()).toMatchObject({entries:3,bytes:90,maxBytes:100});
    expect(cache.stats().byKind).toEqual({editor:{entries:2,bytes:60},workspace:{entries:1,bytes:30}});
    expect(cache.set('editor:a:big',v(41))).toBe(false);expect(cache.get('editor:a:big')).toBeUndefined();expect(cache.stats().bytes).toBe(90);
    expect(cache.set('editor:a:1',v(10))).toBe(true);expect(cache.stats().bytes).toBe(70);   // replacing an entry re-counts it
    cache.deletePrefix('editor:a:');expect(cache.stats()).toMatchObject({entries:1,bytes:30});
    expect(cache.set('é',v(39)+'é')).toBe(false);          // bytes, not characters: 41 bytes
    expect(()=>new ByteBudgetCache(10,11)).toThrow();expect(()=>new ByteBudgetCache(0)).toThrow();
  });
});

describe('the assembly snapshot tag',()=>{
  const inputs={sourceId:'4f643465-c4a3-40e7-9366-c5afbcea65b8',changeSequence:'231336',aliasCount:'23025',aliasNewest:'2026-11-20 22:00:01.5+00',
    heads:[{climb_id:'b',revision:2,revision_id:'r2',operation:'UPSERT',context_ids:['x']},{climb_id:'a',revision:1,revision_id:'r1',operation:'UPSERT',context_ids:[]}]};
  const env={ROCKSUITE_SOURCE_COMMIT:'4e4b5ee',...Object.fromEntries(SNAPSHOT_FLAGS.map(f=>[f,'off']))};
  const tag=assemblySnapshotTag(inputs,env);
  it('is stable for the same inputs and ignores the order the heads were read in',()=>{
    expect(assemblySnapshotTag(inputs,env)).toBe(tag);expect(tag).toMatch(/^[a-f0-9]{64}$/u);
    expect(assemblySnapshotTag({...inputs,heads:[...inputs.heads].reverse()},env)).toBe(tag);
  });
  it('changes with every input the body depends on: a write, an alias delete plus insert, a head, the build and each flag',()=>{
    const changed=[
      assemblySnapshotTag({...inputs,changeSequence:'231337'},env),
      assemblySnapshotTag({...inputs,aliasNewest:'2026-11-20 22:05:00+00'},env),   // count equal, newest moved
      assemblySnapshotTag({...inputs,aliasCount:'23024'},env),
      assemblySnapshotTag({...inputs,heads:[{...inputs.heads[0]!,revision:3},inputs.heads[1]!]},env),
      assemblySnapshotTag({...inputs,sourceId:'a37230ff-ae85-4623-8f1e-1a2b3c4d5e6f'},env),
      assemblySnapshotTag(inputs,{...env,ROCKSUITE_SOURCE_COMMIT:'deadbee'}),
      ...SNAPSHOT_FLAGS.map(flag=>assemblySnapshotTag(inputs,{...env,[flag]:'on:readers-checked:e7@2026-11-21'})),
    ];
    for(const other of changed)expect(other).not.toBe(tag);
    expect(new Set(changed).size).toBe(changed.length);
  });
});

describe('the response cache budget knob (CLIMBING_RESPONSE_CACHE_MIB, 2.8.4)',()=>{
  it('defaults to 128 MiB, accepts 16–512 and keeps an entry within the total',async()=>{
    const {responseCacheBudget}=await import('../src/byte-cache.js');
    expect(responseCacheBudget({})).toEqual({bytes:128*1024*1024,entryBytes:32*1024*1024});
    expect(responseCacheBudget({CLIMBING_RESPONSE_CACHE_MIB:'64'}).bytes).toBe(64*1024*1024);
    expect(responseCacheBudget({CLIMBING_RESPONSE_CACHE_MIB:'16'})).toEqual({bytes:16*1024*1024,entryBytes:16*1024*1024});
    for(const bad of ['8','1024','64.5','x',''])expect(()=>responseCacheBudget({CLIMBING_RESPONSE_CACHE_MIB:bad})).toThrow();
  });
});
