import {describe,it,expect,vi} from 'vitest';
import {unverifiedReadingsEnabled} from '../src/unverified-readings.js';
import {auditUnverifiedReadings} from '../src/unverified-audit.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {newSourceRecord,resolveRecordState,type RecordState} from '../../../src/climbing/record-state.js';
import {emptySourceFields} from '../src/source-record.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';

// Unverified readings, 2.6.0 (docs/rocksuite-unverified-readings.md).
const SOURCE='4f643465-c4a3-40e7-9366-c5afbcea65b8',since='2026-11-21T10:00:00.000Z';
function marked(name:string):RecordState{
  const fields={...emptySourceFields('PROBLEM',name),stage:'DEVELOPMENT_ADVANCED' as const,sources:[{sourceId:SOURCE,subjectId:name}]};
  return newSourceRecord(name,{key:`rocksuite:${SOURCE}:${name}`,revision:1,withdrawn:false,fields:fields as never,claimIds:[],
    unverified:[{field:'name',reason:'DOUBTFUL',since}]});
}
describe('unverified readings at the owner',()=>{
  it('stays off until the readers are checked, and names who checked',()=>{
    expect(unverifiedReadingsEnabled({})).toBe(false);
    expect(unverifiedReadingsEnabled({CLIMBING_UNVERIFIED_READINGS:'off'})).toBe(false);
    expect(unverifiedReadingsEnabled({CLIMBING_UNVERIFIED_READINGS:'on:readers-checked:e7@2026-11-25T10:00Z'})).toBe(true);
    expect(()=>unverifiedReadingsEnabled({CLIMBING_UNVERIFIED_READINGS:'on'})).toThrow(/readers-checked/u);
  });
  it('refuses a marking delivery while off, before any proof or write',async()=>{
    const pool={query:vi.fn(async()=>({rows:[]})),connect:vi.fn()},proof={verify:vi.fn()};
    const ledger=new ClimbLedger(pool as never,{acceptClimb:vi.fn()} as never,proof,{verify:vi.fn()} as never);
    const p=preparedDelivery(),climb=p.records.find(r=>r.id==='climb')!;
    climb.unverified=[{field:'name',reason:'DOUBTFUL'}];
    await expect(ledger.receive(p)).rejects.toMatchObject({name:'ClimbRulesRefusal',reason:'unverified_readings_disabled'});
    expect(proof.verify).not.toHaveBeenCalled();expect(pool.connect).not.toHaveBeenCalled();
  });
  it('audits stored marks against the owner rules and counts them',()=>{
    const a=marked('alpha'),b=marked('beta');
    const audit=auditUnverifiedReadings(new Map([[a.record.id,a],[b.record.id,b]]));
    expect(audit).toMatchObject({ok:true,marked:2,paths:2,byField:{name:2},byReason:{DOUBTFUL:2},bySource:{[SOURCE]:2},contributionsMarking:2});
    const stale={...b,record:{...b.record,verification:undefined}};
    const failed=auditUnverifiedReadings(new Map([[a.record.id,a],[b.record.id,stale]]));
    expect(failed.ok).toBe(false);expect(failed.failures).toEqual([{recordId:'beta',problem:'STALE_VERIFICATION'}]);
    expect(resolveRecordState(a).verification?.unverified[0]?.since).toBe(since);
  });
});
