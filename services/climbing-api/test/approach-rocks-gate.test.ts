import {describe,it,expect,vi,afterEach} from 'vitest';
import {randomUUID} from 'node:crypto';
import {applyApproachRocks,approachRocksAllowed,approachRocksEnabled,approachRockScope,rocksWrite} from '../src/approach-rocks-gate.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {newSourceRecord,type RecordState} from '../../../dist/climbing/record-state.js';
import {emptySourceFields} from '../src/source-record.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';

// 2.10.0 (e7 2026-11-21): the rocks an approach reaches reach records only once every reader accepts them.
const SECTOR='0b6f2c1e-1111-4a6b-8c1d-0000000000b1',OTHER='0b6f2c1e-1111-4a6b-8c1d-0000000000b2';
const state=(id:string,kind:'APPROACH'|'CLIFF'|'BOULDER',extra:Record<string,unknown>={}):RecordState=>newSourceRecord(id,{key:`rocksuite:s:${id}`,revision:1,withdrawn:false,claimIds:[],
  fields:{...emptySourceFields(kind,id),...extra} as never});
const approach=(rockIds?:string[])=>state('a','APPROACH',{sectorId:SECTOR,...(rockIds?{rockIds}:{})});
describe('the approach rocks gate',()=>{
  afterEach(()=>{applyApproachRocks({});});
  it('stays off until the readers are checked',()=>{
    expect(approachRocksEnabled({})).toBe(false);
    expect(()=>approachRocksEnabled({CLIMBING_APPROACH_ROCKS:'on'})).toThrow(/readers-checked/u);
    expect(applyApproachRocks({CLIMBING_APPROACH_ROCKS:'on:readers-checked:e7@2026-11-22T10:00Z'})).toBe(true);
    expect(approachRocksAllowed()).toBe(true);
    expect(applyApproachRocks({})).toBe(false);expect(approachRocksAllowed()).toBe(false);
  });
  it('finds a write that adds or changes rocks, never one that keeps or drops them',()=>{
    const none=approach(),some=approach(['r1']),other=approach(['r2']);
    expect(rocksWrite(new Map([['a',none]]),new Map([['a',some]]))).toBe('a');
    expect(rocksWrite(new Map([['a',some]]),new Map([['a',other]]))).toBe('a');
    expect(rocksWrite(new Map([['a',some]]),new Map([['a',some]]))).toBeUndefined();
    expect(rocksWrite(new Map([['a',some]]),new Map([['a',none]]))).toBeUndefined();
  });
  it('names a walk whose rock is not a live rock of its own sector (Espinhaço: walks on the area, rocks under the sector)',()=>{
    const baieta=state('baieta','CLIFF',{parentId:SECTOR}),elsewhere=state('elsewhere','CLIFF',{parentId:OTHER}),
      gone=state('gone','BOULDER',{parentId:OTHER,stage:'ARCHIVED'});
    const graph=new Map([['baieta',baieta],['elsewhere',elsewhere],['gone',gone]]);
    expect(approachRockScope(graph,new Map([['a',approach(['baieta'])]]))).toBeUndefined();
    expect(approachRockScope(graph,new Map([['a',approach(['baieta','gone'])]]))).toBeUndefined();
    expect(approachRockScope(graph,new Map([['a',approach(['elsewhere'])]]))).toEqual({approachId:'a',rockId:'elsewhere'});
    expect(approachRockScope(graph,new Map([['a',approach(['nowhere'])]]))).toEqual({approachId:'a',rockId:'nowhere'});
  });
  it('refuses a delivery carrying rocks while off, before any proof or write',async()=>{
    const pool={query:vi.fn(async()=>({rows:[]})),connect:vi.fn()},proof={verify:vi.fn()};
    const ledger=new ClimbLedger(pool as never,{acceptClimb:vi.fn()} as never,proof,{verify:vi.fn()} as never);
    const p=preparedDelivery();
    p.records.push({id:'approach',revision:1,aliases:['approach'],replaces:[],evidenceIds:['e'],
      fields:{...emptySourceFields('APPROACH','Walk'),parentId:'area',sectorId:'sector',sources:[{sourceId:p.sourceId,subjectId:randomUUID()}],rockIds:['rock']}});
    await expect(ledger.receive(p)).rejects.toMatchObject({name:'ClimbRulesRefusal',reason:'approach_rocks_disabled'});
    expect(proof.verify).not.toHaveBeenCalled();expect(pool.connect).not.toHaveBeenCalled();
  });
});
