import {readRetiredDevelopmentStages} from '../src/climbing/retired-stage.js';
import {describe,it,expect} from 'vitest';
import {DevelopmentStageSchema,ClimbingRecordSchema} from '../src/climbing/model.js';
import {ClimbingPlaceStageSchema,allowedPlaceStages} from '../src/climbing/place-domain.js';
import {RecordStateSchema,newHumanRecord,resolveRecordState} from '../src/climbing/record-state.js';
import {StageCommandSchema} from '../src/climbing/place-command.js';
import {facilityCreationRecord} from '../src/climbing/facility-command.js';
import {ropedCreationRecord} from '../src/climbing/roped-command.js';
import {lifecyclePresentation} from '../src/map/presentation-registry.js';
import {learningSupport} from '../src/climbing/learning.js';

describe('retired Potential lifecycle',()=>{
 it('cannot be created, selected or offered by the current model',()=>{
  expect(DevelopmentStageSchema.safeParse('POTENTIAL_UNVISITED').success).toBe(false);
  expect(ClimbingPlaceStageSchema.safeParse('POTENTIAL_UNVISITED').success).toBe(false);
  expect(StageCommandSchema.safeParse({operation:'STAGE',id:'place',expectedRevision:1,stage:'POTENTIAL_UNVISITED',observedAt:null}).success).toBe(false);
  expect(Object.keys(lifecyclePresentation)).toEqual(['ARCHIVED','DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED']);
  expect(allowedPlaceStages('SEARCH_AREA')).toEqual(['DEVELOPMENT_STARTED','BUSTED']);
 });
 it('starts new gyms and roped records at Early without inventing observations',()=>{
  for(const record of [facilityCreationRecord('gym','Gym'),ropedCreationRecord('cliff','CLIFF','sector','Cliff'),ropedCreationRecord('route','ROUTE','cliff','Route')]){
   expect(record.stage).toBe('DEVELOPMENT_STARTED');expect(record.establishment).toEqual([]);
   expect(learningSupport(record).object.eligible).toBe(false);
  }
 });
 it('reads retained snapshots as Early without mutating their original bytes',()=>{
  const record=facilityCreationRecord('gym','Old gym'),old=JSON.parse(JSON.stringify(newHumanRecord(record)));
  old.record.stage='POTENTIAL_UNVISITED';old.corrections.stage='POTENTIAL_UNVISITED';old.beforeArchiveStage='POTENTIAL_UNVISITED';
  old.derivations={stage:'POTENTIAL_UNVISITED'};
  const {id:_,revision:__,...fields}=old.record;
  old.contributions=[{key:'source:gym',revision:1,withdrawn:false,fields,claimIds:[]}];
  const bytes=JSON.stringify(old),state=RecordStateSchema.parse(old);
  expect(state.record.stage).toBe('DEVELOPMENT_STARTED');expect(state.corrections.stage).toBe('DEVELOPMENT_STARTED');
  expect(state.derivations?.stage).toBe('DEVELOPMENT_STARTED');expect(state.beforeArchiveStage).toBe('DEVELOPMENT_STARTED');
  expect(state.contributions[0]?.fields.stage).toBe('DEVELOPMENT_STARTED');
  expect(resolveRecordState(state).stage).toBe('DEVELOPMENT_STARTED');expect(JSON.stringify(old)).toBe(bytes);
  expect(ClimbingRecordSchema.safeParse(old.record).success).toBe(false);
 });
});

it('decodes retained snapshot views without changing journal bytes or source text',()=>{
 const saved={name:'POTENTIAL_UNVISITED',stage:'POTENTIAL_UNVISITED',nested:[{lifecycle:'POTENTIAL_UNVISITED',beforeArchiveStage:'POTENTIAL_UNVISITED'}]};
 const bytes=JSON.stringify(saved),view=readRetiredDevelopmentStages(saved);
 expect(view).toEqual({name:'POTENTIAL_UNVISITED',stage:'DEVELOPMENT_STARTED',nested:[{lifecycle:'DEVELOPMENT_STARTED',beforeArchiveStage:'DEVELOPMENT_STARTED'}]});
 expect(JSON.stringify(saved)).toBe(bytes);
});
