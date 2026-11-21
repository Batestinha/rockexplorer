import {describe,it,expect,vi,afterEach} from 'vitest';
import {randomUUID} from 'node:crypto';
import {applyApproachPassages,approachPassagesAllowed,approachPassagesEnabled,passageClimbScope,passagesWrite} from '../src/approach-passages-gate.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {newSourceRecord} from '../../../dist/climbing/record-state.js';
import {emptySourceFields} from '../src/source-record.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';

// Technical passages (2.8.0): no record carries them until every reader does.
const passage={passageId:randomUUID(),kind:'LADDER' as const,position:{point:null,at:'UNKNOWN' as const,precision:'UNKNOWN' as const},
  gear:{},committing:null,direction:null,evidenceIds:['e'],origin:'SOURCE' as const};
const approach=(passages?:typeof passage[])=>newSourceRecord('a',{key:'rocksuite:s:a',revision:1,withdrawn:false,claimIds:[],
  fields:{...emptySourceFields('APPROACH','Walk'),sectorId:'0b6f2c1e-1111-4a6b-8c1d-0000000000b1',...(passages?{approachPassages:passages}:{})}});
describe('the approach passages gate',()=>{
  afterEach(()=>{applyApproachPassages({});});
  it('stays off until the readers are checked',()=>{
    expect(approachPassagesEnabled({})).toBe(false);
    expect(()=>approachPassagesEnabled({CLIMBING_APPROACH_PASSAGES:'on'})).toThrow(/readers-checked/u);
    expect(applyApproachPassages({CLIMBING_APPROACH_PASSAGES:'on:readers-checked:e7@2026-11-27T10:00Z'})).toBe(true);
    expect(approachPassagesAllowed()).toBe(true);
    expect(applyApproachPassages({})).toBe(false);expect(approachPassagesAllowed()).toBe(false);
  });
  it('finds a write that adds or changes passages, never one that keeps them',()=>{
    const none=approach(),some=approach([passage]);
    expect(passagesWrite(new Map([['a',none]]),new Map([['a',some]]))).toBe('a');
    expect(passagesWrite(new Map(),new Map([['a',some]]))).toBe('a');
    expect(passagesWrite(new Map([['a',some]]),new Map([['a',some]]))).toBeUndefined();
    expect(passagesWrite(new Map([['a',some]]),new Map([['a',none]]))).toBeUndefined();
  });
  it('refuses a delivery carrying passages while off, before any proof or write',async()=>{
    const pool={query:vi.fn(async()=>({rows:[]})),connect:vi.fn()},proof={verify:vi.fn()};
    const ledger=new ClimbLedger(pool as never,{acceptClimb:vi.fn()} as never,proof,{verify:vi.fn()} as never);
    const p=preparedDelivery();
    p.records.push({id:'approach',revision:1,aliases:['approach'],replaces:[],evidenceIds:['e'],
      fields:{...emptySourceFields('APPROACH','Walk'),parentId:'area',sectorId:'sector',sources:[{sourceId:p.sourceId,subjectId:randomUUID()}],approachPassages:[passage]}});
    await expect(ledger.receive(p)).rejects.toMatchObject({name:'ClimbRulesRefusal',reason:'approach_passages_disabled'});
    expect(proof.verify).not.toHaveBeenCalled();expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('a passage serves only climbs of its approach\'s sector (2.8.3)',()=>{
  const state=(record:Record<string,unknown>)=>({record:{stage:'DEVELOPMENT_ADVANCED',...record},createdByHuman:false,contributions:[],corrections:{}}) as never;
  const passage=(climbIds:string[])=>({passageId:'p',kind:'RAPPEL',climbIds});
  const graph=(...states:{record:{id:string}}[])=>new Map(states.map(s=>[s.record.id,s])) as never;
  it('accepts climbs of the sector, refuses anything else, and re-checks when a named climb moves',()=>{
    const route=state({id:'r1',kind:'ROUTE',climb:{sectorId:'S'}}),other=state({id:'r2',kind:'ROUTE',climb:{sectorId:'T'}});
    const cliff=state({id:'c',kind:'CLIFF'});
    const approach=(ids:string[])=>state({id:'a',kind:'APPROACH',sectorId:'S',approachPassages:[passage(ids)]});
    expect(passageClimbScope(graph(route,other,cliff),graph(approach(['r1'])))).toBeUndefined();
    expect(passageClimbScope(graph(route,other,cliff),graph(approach(['r2'])))).toBe('a');
    expect(passageClimbScope(graph(route,other,cliff),graph(approach(['c'])))).toBe('a');
    expect(passageClimbScope(graph(route,other,cliff),graph(approach(['missing'])))).toBe('a');
    const current=graph(route,cliff,approach(['r1']));
    expect(passageClimbScope(current,graph(state({id:'r1',kind:'ROUTE',climb:{sectorId:'T'}})))).toBe('a');
    expect(passageClimbScope(current,graph(state({id:'r1',kind:'ROUTE',climb:{sectorId:'S'},name:'renamed'})))).toBeUndefined();
  });
});
