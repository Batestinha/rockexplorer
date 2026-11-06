import {describe,it,expect} from 'vitest';
import {sameGroupingMeasurement} from '../src/repair-grouping.js';
import {ClimbingRecordSchema} from '../../../src/climbing/model.js';
import {newHumanRecord} from '../../../src/climbing/record-state.js';

function state(){return newHumanRecord(ClimbingRecordSchema.parse({id:'sector',revision:0,kind:'SECTOR',name:'Retained sector',
  description:'',parentId:'area',visibility:'PRIVATE',stage:'POTENTIAL_UNVISITED',generated:true,
  spatial:{point:{type:'Point',coordinates:[-9,38]},footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,
}));}
describe('unrelated grouping repair measurement proof',()=>{
  it('admits the historical generated-sector precision normalization while retaining every measurement',()=>{
    const before=state(),after=structuredClone(before);after.record.spatial.precision='UNKNOWN';
    expect(sameGroupingMeasurement(before,after)).toBe(true);
    expect(before.record.spatial.precision).toBe('APPROXIMATE');
    expect(after.record.spatial.precision).toBe('UNKNOWN');
  });
  it('refuses changed positions, uncertainty, evidence and authored or physical records',()=>{
    for(const change of [
      (s:ReturnType<typeof state>)=>{s.record.spatial.point!.coordinates[0]+=0.001;},
      (s:ReturnType<typeof state>)=>{s.record.spatial.horizontalUncertaintyMetres=10;},
      (s:ReturnType<typeof state>)=>{s.record.spatial.evidenceIds=['new observation'];},
      (s:ReturnType<typeof state>)=>{s.record.generated=false;},
      (s:ReturnType<typeof state>)=>{s.record.kind='BOULDER';},
    ]){const before=state(),after=structuredClone(before);after.record.spatial.precision='UNKNOWN';change(after);
      expect(sameGroupingMeasurement(before,after)).toBe(false);}
  });
});
