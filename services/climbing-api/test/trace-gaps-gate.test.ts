import {describe,it,expect,vi,afterEach} from 'vitest';
import {randomUUID} from 'node:crypto';
import {applyTraceGaps,traceGapsAllowed,traceGapsEnabled,traceGapsRecord} from '../src/trace-gaps-gate.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {emptySourceFields} from '../src/source-record.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';

// r2111 (e7 2026-11-22): rules-7 TRACE gaps wait until every reader runs core 2.11.0; route stubs are not gated.
const sha='a'.repeat(64);
const segment=(gaps:unknown)=>({...emptySourceFields('PATH_SEGMENT','Walk'),
  traceComparisons:[{mode:'TRACE',proofSha256:sha,graphSha256:sha,chunkId:randomUUID(),first:0,last:3,traceSha256:sha,outcome:'ALIGNED',...(gaps===undefined?{}:{gaps})}]});
describe('the trace gaps gate',()=>{
  afterEach(()=>{applyTraceGaps({});});
  it('stays off until the readers are checked',()=>{
    expect(traceGapsEnabled({})).toBe(false);
    expect(()=>traceGapsEnabled({CLIMBING_TRACE_GAPS:'on'})).toThrow(/readers-checked/u);
    expect(applyTraceGaps({CLIMBING_TRACE_GAPS:'on:readers-checked:e7@2026-11-22T13:00Z'})).toBe(true);expect(traceGapsAllowed()).toBe(true);
    expect(applyTraceGaps({})).toBe(false);expect(traceGapsAllowed()).toBe(false);
  });
  it('finds any record carrying a gaps key, even an empty one, and nothing else',()=>{
    expect(traceGapsRecord({records:[{id:'s',fields:segment(undefined)}]} as never)).toBeUndefined();
    expect(traceGapsRecord({records:[{id:'s',fields:segment([])}]} as never)).toBe('s');
    expect(traceGapsRecord({records:[{id:'s',fields:segment([{first:0,last:2,reason:'OFF_NETWORK'}])}]} as never)).toBe('s');
  });
  it('refuses a delivery carrying gaps while off, before any proof or write, and lets it through once on',async()=>{
    const pool={query:vi.fn(async()=>({rows:[]})),connect:vi.fn()},proof={verify:vi.fn()};
    const p=preparedDelivery();
    p.records.push({id:'walk',revision:1,aliases:['walk'],replaces:[],evidenceIds:['e'],
      fields:{...segment([{first:0,last:2,reason:'OFF_NETWORK'}]),parentId:'area',sources:[{sourceId:p.sourceId,subjectId:randomUUID()}]}} as never);
    const off=new ClimbLedger(pool as never,{acceptClimb:vi.fn()} as never,proof,{verify:vi.fn()} as never);
    await expect(off.receive(p)).rejects.toMatchObject({name:'ClimbRulesRefusal',reason:'trace_gaps_disabled'});
    expect(proof.verify).not.toHaveBeenCalled();expect(pool.connect).not.toHaveBeenCalled();
    const on=new ClimbLedger(pool as never,{acceptClimb:vi.fn()} as never,proof,{verify:vi.fn()} as never,{traceGaps:true});
    await expect(on.receive(p)).rejects.not.toMatchObject({reason:'trace_gaps_disabled'});
  });
});
