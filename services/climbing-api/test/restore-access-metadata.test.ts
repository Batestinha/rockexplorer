import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {planAccessMetadata} from '../src/restore-access-metadata.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {accessRecord,projectAccess} from '../../../src/climbing/access-projection.js';
import {newHumanRecord,type RecordState} from '../../../src/climbing/record-state.js';

describe('retained access component bases',()=>{
  it('restores original bases and provenance without overwriting subsequent canonical edits',()=>{
    const id=randomUUID(),sector=randomUUID(),pathId=randomUUID(),segmentId=randomUUID(),group=randomUUID();
    const parking={...accessRecord(id,'PARKING','Parking','MEMBERS'),revision:9,sectorIds:[sector],
      spatial:{...accessRecord(id,'PARKING','Parking','MEMBERS').spatial,point:{type:'Point' as const,coordinates:[-8,40] as [number,number]}}};
    const segment={...accessRecord(segmentId,'PATH_SEGMENT','Walk','MEMBERS'),revision:5,
      line:{type:'LineString' as const,coordinates:[[-8,40],[-8.001,40.001]] as [number,number][]}};
    const path={...accessRecord(pathId,'APPROACH','Walk','MEMBERS'),revision:7,sectorId:sector,parentId:sector,parkingId:id,segmentIds:[segmentId]};
    const record=projectAccess([parking,segment,path]).approaches[0]!;
    record.approachId=group;record.identityRevision=2;record.membershipRevision=3;
    record.owners[0]!.approachId=group;record.paths[0]!.notesRevision=4;
    const raw=[{type:'parkings',data:{id,geometry_revision:3,capacity:12,provenance:{source:'MANUAL'},tombstoned_at:null}},
      {type:'approaches',data:{id:group,payload:record}}];
    const originals=raw.map(payload=>({payload,payload_sha256:canonicalHash(payload)}));
    const baseline=new Map<string,RecordState>([parking,segment,path].map(record=>[record.id,{...newHumanRecord(record),record}]));
    const first=planAccessMetadata(originals,baseline,baseline);
    expect(first.changed.get(id)?.record.access).toMatchObject({basisRevision:10,parking:{geometryRevision:3,capacity:12,provenance:{source:'MANUAL'}}});
    const restored=projectAccess([...first.changed.values()].map(s=>s.record)).approaches[0]!;
    expect(restored).toMatchObject({approachId:group,identityRevision:2,membershipRevision:3});
    expect(restored.paths[0]?.notesRevision).toBe(4);
    const changed=new Map(baseline),before=changed.get(pathId)!;
    changed.set(pathId,{...before,record:{...before.record,revision:8,description:'Human correction'}});
    const next=planAccessMetadata(originals,changed,baseline);
    expect(next.changed.has(pathId)).toBe(false);expect(next.receipt.skipped).toContainEqual({id:pathId,reason:'Access values changed after migration'});
    expect(()=>planAccessMetadata([{...originals[0]!,payload_sha256:'0'.repeat(64)}],baseline,baseline)).toThrow(/digest/);
  });
});
