import {describe,it,expect,beforeEach,afterEach} from 'vitest';
import {randomUUID} from 'node:crypto';
import {contribute,editRecord,newSourceRecord,servesParkingOnly,setSketchParkingEstimates,sourceConflicts,type Contribution} from '../src/climbing/record-state.js';
import {ClimbingRecordSchema,type RecordFields} from '../src/climbing/model.js';
import {RockSuiteClimbDeliverySchema,validateCurrentClimbDelivery,ClimbRulesRefusal} from '../src/climbing/climb-delivery.js';
import {projectAccess} from '../src/climbing/access-projection.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';
import {preparedDelivery} from './fixtures/climb-delivery.js';

// Core 2.6.6, user decisions 2026-11-20: a parking printed in another excerpt of the same book serves the climbs whose own
// pages name it (served-by contribution), and a parking the guide only draws is delivered at SKETCH precision, shown estimated.
const PRINTING='7d7f3f8e-2c43-4d6b-9a55-0a3c6f1d2b11',NAMING='1c0a9f55-8b1e-4d7e-b2d4-6a3f7e9c4d22';
const point={type:'Point' as const,coordinates:[-9.41,38.77]};
const T1='0b6f2c1e-1111-4a6b-8c1d-000000000001',T2='0b6f2c1e-1111-4a6b-8c1d-000000000002',PU='0b6f2c1e-1111-4a6b-8c1d-000000000003',
  AREA='0b6f2c1e-1111-4a6b-8c1d-000000000004',P1ID='0b6f2c1e-1111-4a6b-8c1d-000000000005';
function printed(sectorIds=[T1,T2]):Contribution{
  return {key:`rocksuite:${PRINTING}:p1`,revision:1,withdrawn:false,claimIds:[],assertedFields:['kind','name','parentId','spatial','sectorIds','sources','stage'],
    fields:{...emptySourceFields('PARKING','P1'),parentId:AREA,sectorIds,stage:'DEVELOPMENT_ADVANCED',sources:[{sourceId:PRINTING,subjectId:P1ID}],
      spatial:{point,footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:20,evidenceIds:['page-12']}}};
}
/** What the naming source delivers: a copy of the shown parking that asserts only the sectors its own pages name. */
function servedBy(sectorIds=[PU],copy:Partial<RecordFields>={}):Contribution{
  return {key:`rocksuite:${NAMING}:p1`,revision:1,withdrawn:false,claimIds:[],assertedFields:['sectorIds'],
    fields:{...emptySourceFields('PARKING','P1'),parentId:AREA,sectorIds,stage:'DEVELOPMENT_ADVANCED',sources:[{sourceId:NAMING,subjectId:P1ID}],
      spatial:{point,footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:20,evidenceIds:['page-12']},...copy}};
}

describe('a parking another excerpt of the same book prints (served-by)',()=>{
  it('is recognised only as a rocksuite PARKING contribution asserting exactly sectorIds',()=>{
    expect(servesParkingOnly(servedBy())).toBe(true);
    expect(servesParkingOnly(printed())).toBe(false);
    expect(servesParkingOnly({...servedBy(),assertedFields:['sectorIds','name']})).toBe(false);
    expect(servesParkingOnly({...servedBy(),assertedFields:undefined})).toBe(false);
    expect(servesParkingOnly({...servedBy(),key:`source_access:${'a'.repeat(64)}`})).toBe(false);
    expect(servesParkingOnly({...servedBy(),fields:{...servedBy().fields,kind:'SECTOR'}})).toBe(false);
  });
  it('adds the naming source\'s sectors and credit, never its copy of the name or position, without a conflict',()=>{
    const alone=newSourceRecord(P1ID,printed());
    const shared=contribute(alone,servedBy([PU],{name:'Parque velho',spatial:{point:{type:'Point',coordinates:[-9,39]},footprint:null,
      precision:'PRECISE',horizontalUncertaintyMetres:1,evidenceIds:['x']}}));
    expect(shared.record.sectorIds).toEqual([T1,T2,PU]);
    expect(shared.record.name).toBe('P1');
    expect(shared.record.spatial).toEqual(alone.record.spatial);
    expect(shared.record.sources.map(s=>s.sourceId)).toEqual([PRINTING,NAMING]);
    expect(shared.record.sourceResolution?.unresolved).toEqual([]);
    expect(sourceConflicts(shared)).toEqual([]);
    // A sector both name is listed once.
    expect(contribute(alone,servedBy([T2,PU])).record.sectorIds).toEqual([T1,T2,PU]);
  });
  it('is byte-identical to the printing source alone once the naming source withdraws',()=>{
    const alone=newSourceRecord(P1ID,printed());
    const shared=contribute(alone,servedBy());
    const withdrawn=contribute(shared,{...servedBy(),revision:2,withdrawn:true});
    const {revision:_a,...before}=alone.record,{revision:_b,...after}=withdrawn.record;
    expect(after).toEqual(before);
  });
  it('goes with the printing source: a served-by contribution alone keeps no parking',()=>{
    const shared=contribute(newSourceRecord(P1ID,printed()),servedBy());
    const gone=contribute(shared,{...printed(),revision:2,withdrawn:true});
    expect(gone.record.stage).toBe('ARCHIVED');
    expect(gone.record.spatial.point).toBeNull();
    expect(gone.record.sources).toEqual([]);
  });
  it('keeps a person\'s choice of sectors',()=>{
    const shared=contribute(newSourceRecord(P1ID,printed()),servedBy());
    const edited=editRecord(shared,{mutationId:randomUUID(),expectedRevision:shared.record.revision,patch:{sectorIds:[T1]},reset:[]});
    expect(edited.record.sectorIds).toEqual([T1]);
  });
  it('serves the naming source\'s sectors in the access projection',()=>{
    const shared=contribute(newSourceRecord(P1ID,printed()),servedBy());
    const parking=projectAccess([{...shared.record,visibility:'PUBLIC'}]).parkings[0]!;
    expect(parking.placeIds).toEqual([T1,T2,PU,AREA]);
  });
});

describe('a parking the guide only draws (SKETCH precision)',()=>{
  // The owner turns GUIDE_SKETCH on with CLIMBING_SKETCH_PARKINGS (2.6.7); off by default and in every app.
  beforeEach(()=>setSketchParkingEstimates(true));afterEach(()=>setSketchParkingEstimates(false));
  const drawn=(spatial:Partial<RecordFields['spatial']>={}):Contribution=>({...printed(),fields:{...printed().fields,
    spatial:{point,footprint:null,precision:'SKETCH',horizontalUncertaintyMetres:60,evidenceIds:['drawing-3'],...spatial}}});
  it('is marked estimated by the owner, from the drawing\'s evidence',()=>{
    const state=newSourceRecord(P1ID,drawn());
    expect(state.record.parkingEstimate).toEqual({basis:'GUIDE_SKETCH',evidenceIds:['drawing-3']});
    expect(projectAccess([state.record]).parkings[0]!.estimated).toBe(true);
  });
  it('stops being estimated once a re-read places it',()=>{
    const state=contribute(newSourceRecord(P1ID,drawn()),{...printed(),revision:2});
    expect(state.record.parkingEstimate).toBeUndefined();
    expect(projectAccess([state.record]).parkings[0]!.estimated).toBeUndefined();
  });
  it('is never marked while the owner has not turned estimates on, and an issued mark is removed',()=>{
    const marked=newSourceRecord(P1ID,drawn());
    setSketchParkingEstimates(false);
    expect(newSourceRecord(P1ID,drawn()).record.parkingEstimate).toBeUndefined();
    expect(contribute(marked,{...drawn(),revision:2,fields:{...drawn().fields,name:'P1 (drawn)'}}).record.parkingEstimate).toBeUndefined();
  });
  it('stays unmarked for every parking that is not drawn (existing data unchanged)',()=>{
    expect(newSourceRecord(P1ID,printed()).record.parkingEstimate).toBeUndefined();
    expect(newSourceRecord(P1ID,drawn({point:null,precision:'UNKNOWN'})).record.parkingEstimate).toBeUndefined();
  });
  it('pairs GUIDE_SKETCH only with SKETCH precision, and the producer bases only with APPROXIMATE',()=>{
    const base={...printed().fields,id:P1ID,revision:1};
    const sketch={point,footprint:null,precision:'SKETCH' as const,horizontalUncertaintyMetres:60,evidenceIds:['d']};
    expect(ClimbingRecordSchema.safeParse({...base,spatial:sketch,parkingEstimate:{basis:'GUIDE_SKETCH',evidenceIds:['d']}}).success).toBe(true);
    expect(ClimbingRecordSchema.safeParse({...base,parkingEstimate:{basis:'GUIDE_SKETCH',evidenceIds:['d']}}).success).toBe(false);
    expect(ClimbingRecordSchema.safeParse({...base,spatial:sketch,parkingEstimate:{basis:'NEARBY_ROAD',evidenceIds:['d']}}).success).toBe(false);
    expect(ClimbingRecordSchema.safeParse({...base,parkingEstimate:{basis:'NEARBY_ROAD',evidenceIds:['d']}}).success).toBe(true);
  });
});

describe('delivering drawn and shared parkings',()=>{
  function withParking(spatial:RecordFields['spatial'],extra:Record<string,unknown>={}){
    const p=preparedDelivery(),evidence=randomUUID();
    p.records.push({id:'parking',revision:1,aliases:['parking'],replaces:[],evidenceIds:[evidence],...extra,
      fields:{...emptySourceFields('PARKING','P1'),parentId:'area',sectorIds:['sector'],sources:[{sourceId:p.sourceId,subjectId:randomUUID()}],
        spatial:{...spatial,evidenceIds:spatial.evidenceIds.length?[evidence]:[]}}} as never);
    return p;
  }
  const sketch={point,footprint:null,precision:'SKETCH' as const,horizontalUncertaintyMetres:60,evidenceIds:['drawing']};
  const refusal=(raw:unknown)=>{try{validateCurrentClimbDelivery(raw);return undefined;}catch(error){return error instanceof ClimbRulesRefusal?error.reason:String(error);}};
  it('accepts a drawn parking with its drawing as evidence',()=>{
    expect(refusal(withParking(sketch))).toBeUndefined();
  });
  it('refuses a drawn parking without its drawing',()=>{
    expect(refusal(withParking({...sketch,evidenceIds:[]}))).toBe('sketch_parking_evidence_required');
  });
  it('lets a served-by copy carry the printed position without stating it',()=>{
    const p=withParking({...sketch,evidenceIds:[]},{assertedFields:['sectorIds']});
    expect(refusal(p)).toBeUndefined();
  });
  it('refuses a producer-stated GUIDE_SKETCH estimate: the owner issues it',()=>{
    const p=withParking(sketch),parking=p.records.at(-1)!;
    parking.fields.parkingEstimate={basis:'GUIDE_SKETCH',evidenceIds:parking.evidenceIds};
    expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(false);
  });
});
