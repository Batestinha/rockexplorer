import {describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {applySketchParkings,sketchParkingsEnabled} from '../src/sketch-parkings.js';
import {newSourceRecord} from '../../../dist/climbing/record-state.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {emptySourceFields} from '../src/source-record.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';

// Core 2.6.6 (user 2026-11-20): a parking the guide only draws reaches the owner only once every reader accepts its
// GUIDE_SKETCH estimate.
describe('drawn parkings at the owner',()=>{
  it('stays off until the readers are checked, and names who checked',()=>{
    expect(sketchParkingsEnabled({})).toBe(false);
    expect(sketchParkingsEnabled({CLIMBING_SKETCH_PARKINGS:'off'})).toBe(false);
    expect(sketchParkingsEnabled({CLIMBING_SKETCH_PARKINGS:'on:readers-checked:e7@2026-11-25T10:00Z'})).toBe(true);
    expect(()=>sketchParkingsEnabled({CLIMBING_SKETCH_PARKINGS:'on'})).toThrow(/readers-checked/u);
  });
  it('sets resolution to match the flag: GUIDE_SKETCH only while on',()=>{
    const drawn=()=>newSourceRecord('p',{key:'rocksuite:s:p',revision:1,withdrawn:false,claimIds:[],
      fields:{...emptySourceFields('PARKING','P1'),spatial:{point:{type:'Point',coordinates:[-9.5,38.8]},footprint:null,precision:'SKETCH',horizontalUncertaintyMetres:60,evidenceIds:['d']}}}).record;
    try{
      expect(applySketchParkings({CLIMBING_SKETCH_PARKINGS:'on:readers-checked:e7@2026-11-25T10:00Z'})).toBe(true);
      expect(drawn().parkingEstimate).toEqual({basis:'GUIDE_SKETCH',evidenceIds:['d']});
      expect(applySketchParkings({})).toBe(false);
      expect(drawn().parkingEstimate).toBeUndefined();
    }finally{applySketchParkings({});}
  });
  it('refuses a delivery carrying a drawn parking while off, before any proof or write',async()=>{
    const pool={query:vi.fn(async()=>({rows:[]})),connect:vi.fn()},proof={verify:vi.fn()};
    const ledger=new ClimbLedger(pool as never,{acceptClimb:vi.fn()} as never,proof,{verify:vi.fn()} as never);
    const p=preparedDelivery(),evidence=randomUUID();
    p.records.push({id:'parking',revision:1,aliases:['parking'],replaces:[],evidenceIds:[evidence],
      fields:{...emptySourceFields('PARKING','P1'),parentId:'area',sectorIds:['sector'],sources:[{sourceId:p.sourceId,subjectId:randomUUID()}],
        spatial:{point:{type:'Point',coordinates:[-9.5,38.8]},footprint:null,precision:'SKETCH',horizontalUncertaintyMetres:60,evidenceIds:[evidence]}}});
    await expect(ledger.receive(p)).rejects.toMatchObject({name:'ClimbRulesRefusal',reason:'sketch_parkings_disabled'});
    expect(proof.verify).not.toHaveBeenCalled();expect(pool.connect).not.toHaveBeenCalled();
  });
});
