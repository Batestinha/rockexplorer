import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {ClimbingKindSchema,assertClimbingGraph,type ClimbingRecord} from '../src/climbing/model.js';
import {RockSuiteClimbDeliverySchema,missingClimbElements,isClimbSourceContribution,type RockSuiteClimbDelivery} from '../src/climbing/climb-delivery.js';
import {RecordStateSchema,newHumanRecord} from '../src/climbing/record-state.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {ClimbingEditorBrowseIndex} from '../src/climbing/editor-browse.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';
import {completeDelivery} from './fixtures/climb-delivery.js';
import {locationHintOrigin} from '../src/climbing/climb-details.js';

const graph=(p:RockSuiteClimbDelivery)=>p.records.map(r=>({...r.fields,id:r.id,revision:r.revision}));
describe('one RockSuite Climb per import',()=>{
 it('binds hashed legacy access contributions to their retained source provenance',()=>{
  const p=completeDelivery(),fields=p.records.at(-1)!.fields,key='source_access:'+'a'.repeat(64);
  expect(isClimbSourceContribution(key,p.sourceId,fields)).toBe(true);
  expect(isClimbSourceContribution(key,randomUUID(),fields)).toBe(false);
  expect(isClimbSourceContribution(key,p.sourceId,{sources:[]})).toBe(false);
  expect(isClimbSourceContribution(key,p.sourceId,{sources:[...fields.sources,{...fields.sources[0]!,sourceId:randomUUID()}]})).toBe(false);
 });
 it('accepts connected records independent of array order, with direct sector ancestry and a physical rock',()=>{
  const p=completeDelivery();p.records.reverse();expect(RockSuiteClimbDeliverySchema.parse(p)).toEqual(p);assertClimbingGraph(graph(p));
  const index=new ClimbingExplorerIndex(graph(p).map(record=>({record,updatedAt:new Date().toISOString()})),new Map(),'1');
  expect(index.item('rock')?.hasProblems).toBe(true);expect(index.page({related:'rock'}).items.map(r=>r.id)).toContain('climb');
 });
 it('requires a printed grade to bind evidence of the same delivered climb and source',()=>{
  const p=completeDelivery(),climb=p.records.at(-1)!;
  const reading={id:'table',kind:'TABLE' as const,text:'?',sourceId:p.sourceId,evidenceIds:climb.evidenceIds};
  climb.fields.information={schemaVersion:1,gradeReadings:[reading]};
  expect(RockSuiteClimbDeliverySchema.parse(p).records.at(-1)!.fields.information!.gradeReadings).toEqual([reading]);
  for(const candidate of [{...reading,evidenceIds:[]},{...reading,evidenceIds:p.records[0]!.evidenceIds},
    {...reading,sourceId:randomUUID()}]){
    climb.fields.information.gradeReadings=[candidate];
    expect(()=>RockSuiteClimbDeliverySchema.parse(p)).toThrow(/printed grade must cite its own record/);
  }
 });
 it('rejects Raw Facts, parent-only imports, two climbs and disconnected context',()=>{
  const p=completeDelivery();expect(RockSuiteClimbDeliverySchema.safeParse({...p,facts:[]} ).success).toBe(false);
  expect(RockSuiteClimbDeliverySchema.safeParse({...p,records:p.records.slice(0,-1)}).success).toBe(false);
  expect(RockSuiteClimbDeliverySchema.safeParse({...p,records:[...p.records,{...p.records.at(-1)!,id:'other'}]}).success).toBe(false);
  expect(RockSuiteClimbDeliverySchema.safeParse({...p,records:[...p.records,{...p.records[0]!,id:'empty-region'}]}).success).toBe(false);
 });
 it('rejects unavailable media and a line on a different photo revision',()=>{
  const p=completeDelivery();p.records.at(-1)!.fields.media[0]!.status='PENDING';expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(false);
  p.records.at(-1)!.fields.media[0]!.status='READY';p.records.at(-1)!.fields.climb!.drawings[0]!.photoSha256='b'.repeat(64);
  expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(false);
 });
 it('accepts an unnamed climb with vague whereabouts, keeps it discoverable, and requires an assessment for every omission',()=>{
  const p=completeDelivery(),c=p.records.at(-1)!;p.records=[c];c.fields.parentId=null;c.fields.name='';c.fields.printedLabel='12';c.fields.spatial.point=null;c.fields.spatial.precision='UNKNOWN';c.fields.media=[];
  c.fields.climb={schemaVersion:1,sectorId:null,areaId:null,regionId:null,rockId:null,routeId:null,drawings:[],omissions:[],locationHint:{description:'Mito Alentejano, approach from Vimieiro',evidenceIds:c.evidenceIds}};
  const id=randomUUID();p.assembly.assessmentIds=[id];
  c.fields.climb.omissions=missingClimbElements({...c.fields,id:c.id,revision:1}).map(element=>({element,reason:'Verified absent in the retained source',
   sourceDocumentId:p.sourceDocumentId,sourceSha256:p.sourceSha256,assessmentId:id,evidenceSha256:'c'.repeat(64)}));
  expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(true);assertClimbingGraph(graph(p));
  const index=new ClimbingExplorerIndex(graph(p).map(record=>({record,updatedAt:new Date().toISOString()})),new Map(),'1');
  expect(index.page({q:'Mito Alentejano'}).items.map(r=>r.id)).toEqual(['climb']);
  expect(new ClimbingEditorBrowseIndex(index).nodes({q:'Mito Alentejano',mode:'FLAT'}).map(n=>n.problemId)).toContain('climb');
  expect(index.item('climb')?.name).toBe('Unnamed climb · 12');expect(index.item('climb')?.geometry).toBeNull();
  delete c.fields.climb.locationHint;expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(false);
  c.fields.climb.locationHint={description:'Mito Alentejano',evidenceIds:c.evidenceIds};
  c.fields.climb.omissions.pop();expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(false);
 });
 // 2.11.0 (e7/032a79, Diedrito): an ancestor's whereabouts says whose it is, and names one of the climb's declared ancestors.
 it('accepts an inherited whereabouts only from a declared ancestor of its kind, and attributes it in a view',()=>{
  const p=completeDelivery(),c=p.records.find(r=>r.id==='climb')!;
  c.fields.climb!.locationHint={description:'Junto à Casa da Pirolita',evidenceIds:c.evidenceIds,inheritedFrom:{id:'area',kind:'AREA'}};
  expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(true);
  c.fields.climb!.locationHint.inheritedFrom={id:'area',kind:'SECTOR'};expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(false);
  c.fields.climb!.locationHint.inheritedFrom={id:'elsewhere',kind:'AREA'};expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(false);
  delete c.fields.climb!.locationHint.inheritedFrom;expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(true);
  const ancestors=[{id:'r',name:'Sintra',kind:'REGION'},{id:'a',name:'Casa da Pirolita',kind:'AREA'},{id:'s1',name:'Alto',kind:'SECTOR'},{id:'s2',name:'Baixo',kind:'SECTOR'}];
  expect(locationHintOrigin(ancestors,{inheritedFrom:{id:'a',kind:'AREA'}})?.name).toBe('Casa da Pirolita');
  // A delivered id the owner merged under another record: the nearest ancestor of that kind.
  expect(locationHintOrigin(ancestors,{inheritedFrom:{id:'delivered-sector',kind:'SECTOR'}})?.name).toBe('Baixo');
  expect(locationHintOrigin(ancestors,{})).toBeUndefined();expect(locationHintOrigin(ancestors,undefined)).toBeUndefined();
 });
 it('reads a historical low cliff as the same boulder and forbids new low cliffs',()=>{
  const rock=graph(completeDelivery()).find(r=>r.id==='rock')!;
  const old={...newHumanRecord(rock),record:{...rock,kind:'LOW_CLIFF'}};
  expect(RecordStateSchema.parse(old).record).toEqual(rock);expect(ClimbingKindSchema.safeParse('LOW_CLIFF').success).toBe(false);
 });
});
