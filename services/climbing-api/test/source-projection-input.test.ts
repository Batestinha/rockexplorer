import {describe,it,expect,vi} from 'vitest';
import type {PoolClient} from 'pg';
import {sourceProjectionHeads} from '../src/source-projection-input.js';
import {sourcePayload} from './source-fixtures.js';
describe('bounded projection input cursor',()=>{
  const row=()=>{const payload=sourcePayload(),fact=payload.facts[0]!;
    return {source_system:payload.sourceSystem,source_id:payload.sourceId,sequence:'1',received_at:'2026-11-13T12:00:00Z',fact:{
      sourceSubjectId:fact.sourceSubjectId,subjectKind:fact.subjectKind,observationId:fact.observationId,revisionId:fact.revisionId,
      operation:fact.operation,field:fact.field,value:fact.value,visibility:fact.visibility,uncertain:fact.uncertain,
      approval:{kind:fact.approval.kind},derivation:{origin:fact.derivation.origin,recipe:fact.derivation.recipe,scannerDerived:fact.derivation.scannerDerived}}};};
  it('reads successive bounded pages and closes the cursor when complete',async()=>{
    const first=row(),second=row(),pages=[[first],[second],[]];
    const client={query:vi.fn(async(sql:string)=>({rows:sql.startsWith('SELECT')?[{count:2,bytes:'1024'}]:sql.startsWith('FETCH')?pages.shift()!:[]}))};
    const result=await sourceProjectionHeads(client as unknown as PoolClient);
    expect(result).toHaveLength(2);expect(result[0]!.fact).not.toHaveProperty('citation');
    expect(result[0]!.fact.approval.kind).toBe('fact_decision');expect(result[0]!.fact.derivation.recipe).toBe('printed');
    expect(client.query.mock.calls.filter(([sql])=>sql.startsWith('FETCH')).map(([sql])=>sql)).toEqual(Array(3).fill('FETCH FORWARD 1000 FROM climbing_source_projection'));
    expect(client.query.mock.calls.at(-1)).toEqual(['CLOSE climbing_source_projection']);
  });
  it('closes its cursor when a stored projection field is invalid',async()=>{
    const invalid=row();invalid.fact.visibility='OTHER' as never;
    const client={query:vi.fn(async(sql:string)=>({rows:sql.startsWith('SELECT')?[{count:1,bytes:'512'}]:sql.startsWith('FETCH')?[invalid]:[]}))};
    await expect(sourceProjectionHeads(client as unknown as PoolClient)).rejects.toThrow();
    expect(client.query.mock.calls.at(-1)).toEqual(['CLOSE climbing_source_projection']);
  });
  it.each([{count:100001,bytes:'1'},{count:1,bytes:String(128*1024*1024+1)}])('refuses an oversized decoded input before fetching rows: %j',async bound=>{
    const client={query:vi.fn(async()=>({rows:[bound]}))};
    await expect(sourceProjectionHeads(client as unknown as PoolClient)).rejects.toThrow('decoded-byte bound');
    expect(client.query).toHaveBeenCalledTimes(1);
  });
});
