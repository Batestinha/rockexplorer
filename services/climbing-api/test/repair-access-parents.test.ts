import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {planAccessParents} from '../src/repair-access-parents.js';
import {accessRecord} from '../../../src/climbing/access-projection.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';
import {newHumanRecord,newSourceRecord,type RecordState} from '../../../src/climbing/record-state.js';

describe('access parent repair',()=>{
  const region=accessRecord(randomUUID(),'REGION','Region','PUBLIC'),area={...accessRecord(randomUUID(),'AREA','Area','PUBLIC'),parentId:region.id};
  const sector={...accessRecord(randomUUID(),'SECTOR','Sector','PUBLIC'),parentId:area.id},other={...accessRecord(randomUUID(),'SECTOR','Other','PUBLIC'),parentId:area.id};
  const segment={...accessRecord(randomUUID(),'PATH_SEGMENT','Walk','PUBLIC'),line:{type:'LineString' as const,coordinates:[[-8,40],[-8.001,40.001]] as [number,number][]}};
  /** A record saved before the rule, parented by its sector. */
  const legacy=(record:ClimbingRecord)=>ClimbingRecordSchema.innerType().parse(record) as ClimbingRecord;
  it('moves approaches and parking out of their sector to its area, keeping the sector link and current component bases',()=>{
    const approach=legacy({...accessRecord(randomUUID(),'APPROACH','Walk','PUBLIC'),parentId:sector.id,sectorId:sector.id,segmentIds:[segment.id],revision:4,
      access:{basisRevision:4,groupId:randomUUID(),identityRevision:1,membershipRevision:1}});
    const parking=legacy({...accessRecord(randomUUID(),'PARKING','Parking','PUBLIC'),parentId:sector.id,sectorIds:[other.id],
      spatial:{...accessRecord('x','PARKING','Parking','PUBLIC').spatial,point:{type:'Point',coordinates:[-8,40]}}});
    const fine={...accessRecord(randomUUID(),'PARKING','Fine','PUBLIC'),parentId:area.id,sectorIds:[sector.id]};
    const current=new Map<string,RecordState>([region,area,sector,other,segment,approach,parking,fine].map(r=>[r.id,{...newHumanRecord(r),record:r}]));
    const plan=planAccessParents(current);
    expect(plan.moves.map(m=>m.id).sort()).toEqual([approach.id,parking.id].sort());
    const movedApproach=plan.changed.get(approach.id)!,movedParking=plan.changed.get(parking.id)!;
    expect(movedApproach.record).toMatchObject({parentId:area.id,sectorId:sector.id,revision:5,access:{basisRevision:5}});
    expect(movedApproach.corrections.parentId).toBe(area.id);
    expect(movedParking.record).toMatchObject({parentId:area.id,sectorIds:[other.id,sector.id].sort()});
    expect(movedParking.corrections.sectorIds).toEqual([other.id,sector.id].sort());
    expect(plan.changed.has(fine.id)).toBe(false);
    expect(planAccessParents(new Map([...current,...plan.changed])).moves).toEqual([]);
  });
  it('leaves source-contributed values to the source when no correction pins them',()=>{
    const approach=legacy({...accessRecord(randomUUID(),'APPROACH','Walk','PUBLIC'),parentId:sector.id,sectorId:sector.id});
    const {id,revision,...fields}=approach;
    const state=newSourceRecord(id,{key:'source_access:test',revision:1,withdrawn:false,fields,claimIds:[]});
    const current=new Map<string,RecordState>([...[region,area,sector].map(r=>[r.id,newHumanRecord(r)] as const),[id,{...state,record:{...state.record,parentId:sector.id}}]]);
    const plan=planAccessParents(current);
    expect(plan.changed.get(id)!.record.parentId).toBe(area.id);
    expect(plan.changed.get(id)!.corrections).toEqual({});
  });
});
