import {describe,it,expect} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {CHARACTERISTIC_REGISTRY_DOCUMENT,CHARACTERISTIC_REGISTRY_SHA256} from '../src/climbing/characteristics.js';
import {CLIMBING_CHARACTERISTIC_REGISTRY,climbingCharacteristicAppliesTo} from '../src/climbing/characteristic-registry.js';
import {ClimbingRecordSchema,type ClimbingKind} from '../src/climbing/model.js';
import {canonicalValue,newHumanRecord,newSourceRecord,editRecord,contribute} from '../src/climbing/record-state.js';
import {fieldValue} from '../src/climbing/fields.js';
import {validateCoreSourceClaim} from '../src/climbing/source-claims.js';
const tide={key:'TIDE_DEPENDENT' as const,valueSchemaVersion:1 as const,value:{}};
const highball={key:'HIGHBALL' as const,valueSchemaVersion:1 as const,value:{}};
const record=(kind:ClimbingKind)=>ClimbingRecordSchema.parse({id:'target',revision:1,kind,name:'Place',description:'',parentId:'sector',
  visibility:'PRIVATE',stage:'SCOUTED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
describe('one current characteristic registry',()=>{
  it('keeps the immutable historical registry while using canonical low-cliff and approach kinds',()=>{
    expect(createHash('sha256').update(canonicalValue(CHARACTERISTIC_REGISTRY_DOCUMENT)).digest('hex')).toBe(CHARACTERISTIC_REGISTRY_SHA256);
    expect(CLIMBING_CHARACTERISTIC_REGISTRY.contract).toBe('rockexplorer.characteristics.v1');
    expect(climbingCharacteristicAppliesTo('TIDE_DEPENDENT','LOW_CLIFF')).toBe(true);
    expect(climbingCharacteristicAppliesTo('APPROACH_SAFETY','APPROACH')).toBe(true);
    expect(climbingCharacteristicAppliesTo('HIGHBALL','LOW_CLIFF')).toBe(false);
    const claim={...tide,schemaVersion:1,evidence:'Guide'};
    expect(()=>validateCoreSourceClaim('low_cliff','characteristic',claim)).not.toThrow();
    expect(()=>validateCoreSourceClaim('wall','characteristic',claim)).not.toThrow();
    expect(()=>validateCoreSourceClaim('parking','characteristic',claim)).toThrow(/does not apply/);
  });
  it('applies the same subject rule to field, ordinary edit, creation and source contribution',()=>{
    const cliff=record('LOW_CLIFF'),state=newHumanRecord(cliff);
    expect(newHumanRecord({...cliff,characteristics:[tide]}).record.characteristics).toEqual([tide]);
    expect(fieldValue({...cliff,characteristics:[tide]},{field:'CHARACTERISTIC',key:'TIDE_DEPENDENT'})).toEqual(tide);
    expect(()=>fieldValue(cliff,{field:'CHARACTERISTIC',key:'HIGHBALL'})).toThrow(/does not apply/);
    expect(()=>newHumanRecord({...cliff,characteristics:[highball]})).toThrow(/does not apply/);
    expect(()=>editRecord(state,{mutationId:randomUUID(),expectedRevision:1,patch:{characteristics:[highball]},reset:[]})).toThrow(/does not apply/);
    const {id,revision,...fields}=cliff,claim={key:'source',revision:1,withdrawn:false,fields:{...fields,characteristics:[highball]},claimIds:[]};
    expect(()=>newSourceRecord(id,claim)).toThrow(/does not apply/);
    expect(()=>contribute(state,claim)).toThrow(/does not apply/);
    expect(newSourceRecord(id,{...claim,fields:{...fields,characteristics:[tide]}}).record.characteristics).toEqual([tide]);
  });
});
