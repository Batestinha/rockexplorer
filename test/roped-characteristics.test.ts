import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {climbingCharacteristicAppliesTo} from '../src/climbing/characteristic-registry.js';
import {CharacteristicMutationValueSchema,matchesCharacteristicFilters} from '../src/climbing/characteristics.js';
import {CharacteristicFilterQueryV2Schema,matchesCharacteristicValue} from '../src/climbing/characteristic-filters.js';
import {validateCoreSourceClaim} from '../src/climbing/source-claims.js';
import {qualityFromPrinted,rockTypeFromPrinted} from '../src/climbing/source-characteristics.js';
import {RopedClimbSchema,emptyRopedClimb} from '../src/climbing/roped-model.js';
import {canonicalValue} from '../src/climbing/record-state.js';
import {characteristicLabel} from '../src/CharacteristicTags.js';

const record=(kind:ClimbingRecord['kind'],extra:Partial<ClimbingRecord>={})=>ClimbingRecordSchema.parse({
  id:'climb',revision:1,kind,name:'Climb',description:'',parentId:'parent',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
  spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],
  media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,
  ...(kind==='ROUTE'||kind==='PITCH'?{roped:emptyRopedClimb()}:{}),
  ...(kind==='ROUTE'?{route:{schemaVersion:1,pitchIds:[],pitchSequenceComplete:false,statedPitchCount:null,variantOfId:null,belays:[],startDirections:'',startSegmentIds:[],descents:[]}}:{}),
  ...(kind==='PITCH'?{pitch:{schemaVersion:1,startBelayId:null,endBelayId:null}}:{}),...extra});

describe('quality and rock type of a climb',()=>{
  it('keeps quality on climbs while rock type also describes rocks and source place summaries',()=>{
    for(const key of ['QUALITY','ROCK_TYPE'] as const){
      for(const kind of ['PROBLEM','ROUTE','PITCH'] as const)expect(climbingCharacteristicAppliesTo(key,kind)).toBe(true);
      for(const kind of ['SECTOR','CLIFF','BOULDER','AREA'] as const)expect(climbingCharacteristicAppliesTo(key,kind)).toBe(key==='ROCK_TYPE');
    }
    const quality={key:'QUALITY' as const,valueSchemaVersion:1 as const,value:{stars:3,outOf:5}};
    expect(record('ROUTE',{characteristics:[quality]}).characteristics).toEqual([quality]);
    expect(()=>validateCoreSourceClaim('route','characteristic',{...quality,schemaVersion:1,evidence:'Quality column'})).not.toThrow();
    expect(()=>validateCoreSourceClaim('sector','characteristic',{...quality,schemaVersion:1,evidence:'Quality column'})).toThrow(/does not apply/u);
  });
  it('keeps a rating on its own scale and a rock type in words or by taxonomy',()=>{
    const parse=(key:'QUALITY'|'ROCK_TYPE',value:unknown)=>CharacteristicMutationValueSchema.safeParse({key,valueSchemaVersion:1,value}).success;
    expect(parse('QUALITY',{stars:0})).toBe(true);
    expect(parse('QUALITY',{stars:4,outOf:3})).toBe(false);
    expect(parse('QUALITY',{stars:1.5})).toBe(true);
    expect(parse('ROCK_TYPE',{printed:'Granite',rockTypeIds:['granite']})).toBe(true);
    expect(parse('ROCK_TYPE',{rockTypeIds:['granite','granite']})).toBe(false);
    expect(parse('ROCK_TYPE',{})).toBe(false);
  });
  it('reads printed ratings as stars and never words as a rating',()=>{
    expect(qualityFromPrinted('★★')).toEqual({stars:2});
    expect(qualityFromPrinted('***')).toEqual({stars:3});
    expect(qualityFromPrinted(' 3 ')).toEqual({stars:3});
    expect(qualityFromPrinted('0')).toEqual({stars:0});
    expect(qualityFromPrinted('★★☆')).toEqual({stars:2,outOf:3});
    for(const text of ['','Five-star route.','muito boa','11','★2'])expect(qualityFromPrinted(text)).toBeNull();
  });
  it('names a rock type only where the printed words name it exactly',()=>{
    expect(rockTypeFromPrinted('Granite')).toEqual({printed:'Granite',rockTypeIds:['granite']});
    expect(rockTypeFromPrinted('Limestone and Marble')).toEqual({printed:'Limestone and Marble',rockTypeIds:['limestone','marble']});
    expect(rockTypeFromPrinted('calcário')).toEqual({printed:'calcário',rockTypeIds:['limestone']});
    expect(rockTypeFromPrinted('Calcário e mármore.')).toEqual({printed:'Calcário e mármore.',rockTypeIds:['limestone','marble']});
    expect(rockTypeFromPrinted('basalt dike')).toEqual({printed:'basalt dike'});
    expect(rockTypeFromPrinted('')).toBeNull();
    expect(rockTypeFromPrinted('x'.repeat(241))).toBeNull();
  });
  it('filters by a minimum star count',()=>{
    const filters=CharacteristicFilterQueryV2Schema.parse([{key:'QUALITY',facetId:'minimumStars',value:3}]);
    expect(matchesCharacteristicValue({key:'QUALITY',valueSchemaVersion:1,value:{stars:3}},filters)).toBe(true);
    expect(matchesCharacteristicValue({key:'QUALITY',valueSchemaVersion:1,value:{stars:2,outOf:5}},filters)).toBe(false);
    const read=(stars:number)=>({key:'QUALITY' as const,valueSchemaVersion:1 as const,resolution:'DIRECT' as const,
      sourceSubject:{kind:'PROBLEM' as const,subjectId:'00000000-0000-4000-8000-000000000000'},value:{stars}});
    expect(matchesCharacteristicFilters([read(2)],[{key:'QUALITY',minimumStars:2}])).toBe(true);
    expect(matchesCharacteristicFilters([read(1)],[{key:'QUALITY',minimumStars:2}])).toBe(false);
  });
  it('labels a rating with its scale only when the scale is known, and a rock type by name',()=>{
    expect(characteristicLabel({key:'QUALITY',value:{stars:3,outOf:5}})).toBe('★★★☆☆ · quality · 3/5');
    // Without a stated scale no stars are drawn (2026-11-22): the number as printed, scale unknown.
    expect(characteristicLabel({key:'QUALITY',value:{stars:2}})).toBe('quality 2 · scale unknown');
    expect(characteristicLabel({key:'QUALITY',value:{stars:0}})).toBe('quality 0 · scale unknown');
    expect(characteristicLabel({key:'ROCK_TYPE',value:{printed:'Limestone and Marble',rockTypeIds:['limestone','marble']}},undefined,'pt'))
      .toBe('Rock type · Calcário, Mármore');
    expect(characteristicLabel({key:'ROCK_TYPE',value:{printed:'basalt dike'}})).toBe('Rock type · basalt dike');
  });
});

describe('quickdraws and rope length',()=>{
  it('are optional so records written before them keep their exact serialization',()=>{
    const before=emptyRopedClimb();
    expect(Object.hasOwn(before,'quickdrawCount')).toBe(false);
    expect(canonicalValue(RopedClimbSchema.parse(before))).toBe(canonicalValue(before));
    expect(RopedClimbSchema.parse({...before,quickdrawCount:12,ropeLengthMetres:70})).toMatchObject({quickdrawCount:12,ropeLengthMetres:70});
    expect(RopedClimbSchema.parse({...before,quickdrawCount:null,ropeLengthMetres:null})).toMatchObject({quickdrawCount:null});
    expect(RopedClimbSchema.safeParse({...before,quickdrawCount:-1}).success).toBe(false);
    expect(RopedClimbSchema.safeParse({...before,ropeLengthMetres:0}).success).toBe(false);
  });
});
