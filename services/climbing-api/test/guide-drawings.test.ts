import {describe,it,expect,vi} from 'vitest';
import {guideDrawingsEnabled} from '../src/guide-drawings.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {evaluateImportPolicy} from '../src/import-policy.js';
import {newSourceRecord} from '../../../src/climbing/record-state.js';
import type {ClimbingRecord,RecordFields} from '../../../src/climbing/model.js';
import {emptySourceFields} from '../src/source-record.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';

// Guide drawings (2.7.1): kept with their producer until every reader accepts GUIDE_DRAWING.
const U1='6a1f0c2e-0000-4000-8000-000000000001',U2='6a1f0c2e-0000-4000-8000-000000000002';
const drawing=(problemIds:string[],sourceId:string,sourceDocumentId:string):RecordFields['media'][number]=>({id:'g1',kind:'GUIDE_DRAWING',assetId:'g1',
  revision:1,problemIds,provider:'CATALOG',sha256:'d'.repeat(64),byteSize:1000,mimeType:'image/jpeg',status:'READY',
  source:{sourceId,sourceDocumentId,mapId:'fig',page:3,role:'FIGURE',crop:[0,0,0.5,0.5],order:0}});
describe('guide drawings at the owner',()=>{
  it('stays off until the readers are checked, and names who checked',()=>{
    expect(guideDrawingsEnabled({})).toBe(false);
    expect(guideDrawingsEnabled({CLIMBING_GUIDE_DRAWINGS:'off'})).toBe(false);
    expect(guideDrawingsEnabled({CLIMBING_GUIDE_DRAWINGS:'on:readers-checked:e7@2026-11-26T10:00Z'})).toBe(true);
    expect(()=>guideDrawingsEnabled({CLIMBING_GUIDE_DRAWINGS:'on'})).toThrow(/readers-checked/u);
  });
  it('refuses a delivery carrying one while off, before any proof or write',async()=>{
    const pool={query:vi.fn(async()=>({rows:[]})),connect:vi.fn()},proof={verify:vi.fn()};
    const ledger=new ClimbLedger(pool as never,{acceptClimb:vi.fn()} as never,proof,{verify:vi.fn()} as never);
    const p=preparedDelivery();p.records.find(r=>r.id==='rock')!.fields.media=[drawing(['climb'],p.sourceId,p.sourceDocumentId)];
    await expect(ledger.receive(p)).rejects.toMatchObject({name:'ClimbRulesRefusal',reason:'guide_drawings_disabled'});
    expect(proof.verify).not.toHaveBeenCalled();expect(pool.connect).not.toHaveBeenCalled();
  });
  it('counts a drawing listing a problem as its topo, on the problem, its rock or the sector',()=>{
    const state=(id:string,kind:ClimbingRecord['kind'],parentId:string|null,media:RecordFields['media']=[])=>newSourceRecord(id,{key:'climbing_ingest:guide:'+id,revision:1,
      withdrawn:false,claimIds:[],fields:{...emptySourceFields(kind,id),parentId,stage:'DEVELOPMENT_ADVANCED',sources:[{sourceId:'guide',subjectId:id}],media}});
    const tree=(holder:'p'|'b'|'s')=>new Map([state('r','REGION',null),state('a','AREA','r'),state('s','SECTOR','a',holder==='s'?[drawing(['p'],U1,U2)]:[]),
      state('b','BOULDER','s',holder==='b'?[drawing(['p'],U1,U2)]:[]),state('p','PROBLEM','b',holder==='p'?[drawing(['p'],U1,U2)]:[]),state('q','PROBLEM','b')].map(s=>[s.record.id,s]));
    for(const holder of ['p','b','s'] as const){
      const findings=evaluateImportPolicy(tree(holder)).findings.filter(f=>f.code==='problem_without_description_or_topo').map(f=>f.recordId).sort();
      expect(findings).toEqual(['q']);
    }
  });
});
