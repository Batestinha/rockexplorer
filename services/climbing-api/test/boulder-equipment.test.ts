import {describe,expect,it,vi} from 'vitest';
import {ClimbingExplorerIndex} from '../../../src/climbing/explorer.js';
import {newSourceRecord} from '../../../src/climbing/record-state.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {canonicalHash} from '../src/canonical-hash.js';

const payload=()=>{
  const delivery=preparedDelivery(),record=delivery.records.find(item=>item.id===delivery.climbId)!;
  const equipment=[
    {id:'bolt-condition',text:'Bolt Conditions: No bolts',sourceId:delivery.sourceId,evidenceIds:['bolt-cell']},
    {id:'rebolted',text:'Rebolted: No',sourceId:delivery.sourceId,evidenceIds:['rebolted-cell']},
  ];
  record.evidenceIds=[...record.evidenceIds,'bolt-cell','rebolted-cell'];
  record.fields.information={schemaVersion:1,equipment};
  return {delivery,record,equipment};
};

describe('equipment observations on an imported boulder problem',()=>{
  it('accepts cited narratives through the actual owner ledger, retains them in Details and replays its receipt',async()=>{
    const {delivery,record,equipment}=payload();
    let committed:{receipt:unknown;payload_sha256:string}|undefined;
    const client={
      release:vi.fn(),
      query:vi.fn(async(sql:string,values:unknown[]=[]):Promise<{rows:unknown[]}>=>{
        if(sql.includes('max(sequence)'))return {rows:[{value:'1'}]};
        if(sql.includes('INSERT INTO climbing.climb_deliveries')){
          committed={receipt:JSON.parse(String(values[9])),payload_sha256:String(values[6])};
        }
        return {rows:[]};
      }),
    };
    const pool={query:vi.fn(async()=>({rows:committed?[committed]:[]})),connect:vi.fn(async()=>client)};
    const proof={verify:vi.fn(async()=>({verified:true}))};
    const acceptClimb=vi.fn(async(_client:unknown,_payload:typeof delivery)=>true);
    const ledger=new ClimbLedger(pool as never,{acceptClimb},proof,{verify:async()=>[],markReferenced:async()=>{}});
    const receipt=await ledger.receive(delivery);
    expect(receipt.payloadSha256).toBe(canonicalHash(delivery));
    await expect(ledger.receive(delivery)).resolves.toEqual(receipt);
    const conflicting=structuredClone(delivery);
    conflicting.records.find(item=>item.id===record.id)!.fields.information!.equipment![0]!.text='Changed source text';
    await expect(ledger.receive(conflicting)).rejects.toThrow('climb_idempotency_conflict');
    expect(acceptClimb).toHaveBeenCalledTimes(1);
    expect(proof.verify).toHaveBeenCalledTimes(1);
    expect(pool.connect).toHaveBeenCalledTimes(1);
    const received=acceptClimb.mock.calls[0]!;
    expect(received[1].records.find(item=>item.id===record.id)!.fields.information!.equipment).toEqual(equipment);
    const graph=received[1].records.map(item=>({record:newSourceRecord(item.id,{key:'guide:'+item.id,revision:1,
      withdrawn:false,fields:item.fields,claimIds:item.evidenceIds}).record,updatedAt:'2026-11-16T12:00:00Z'}));
    const current=graph.find(item=>item.record.id===record.id)!.record;
    const details=new ClimbingExplorerIndex(graph,new Map(),'test').item(current.id)?.details;
    expect(current.kind).toBe('PROBLEM');
    expect(current.roped).toBeUndefined();
    expect(details?.information?.equipment).toEqual(equipment);
  });

  it.each(['missing citation','wrong record','wrong source','typed hardware','physical rock'])('refuses %s before proof or write',async mode=>{
    const {delivery,record,equipment}=payload(),rock=delivery.records.find(item=>item.fields.kind==='BOULDER')!;
    if(mode==='missing citation')equipment[0]!.evidenceIds=[];
    if(mode==='wrong record'){rock.evidenceIds.push('bolt-cell');record.evidenceIds=record.evidenceIds.filter(id=>id!=='bolt-cell');}
    if(mode==='wrong source')equipment[0]!.sourceId='another guide';
    if(mode==='typed hardware')Object.assign(equipment[0]!,{component:'BOLTS',condition:'MISSING'});
    if(mode==='physical rock'){rock.fields.information=record.fields.information;delete record.fields.information;}
    const pool={query:vi.fn(),connect:vi.fn()},proof={verify:vi.fn()};
    const ledger=new ClimbLedger(pool as never,{acceptClimb:vi.fn()},proof,{verify:async()=>[],markReferenced:async()=>{}});
    const reason=['missing citation','wrong record','wrong source'].includes(mode)?/cite its own record’s source evidence/u:/Invalid RockSuite Record/u;
    await expect(ledger.receive(delivery)).rejects.toThrow(reason);
    expect(proof.verify).not.toHaveBeenCalled();
    expect(pool.connect).not.toHaveBeenCalled();
  });
});
