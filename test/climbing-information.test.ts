import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {INFORMATION_PARITY_FIXTURES} from '../src/climbing/information-contract.js';
import {validateCoreSourceClaim} from '../src/climbing/source-claims.js';
import {ClimbingRecordSchema,assertClimbingGraph,type ClimbingKind} from '../src/climbing/model.js';
import {ClimbingCharacteristicReadSchema} from '../src/climbing/editor-browse.js';
import {ClimbingCatalogCharacteristicSchema,CharacteristicMutationValueSchema} from '../src/climbing/characteristics.js';
import {newHumanRecord,newSourceRecord,editRecord,replaceRecordReferences,contribute} from '../src/climbing/record-state.js';
import {FieldEditSchema,fieldPatch,fieldValue} from '../src/climbing/fields.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';

const record=(kind:ClimbingKind='PROBLEM')=>ClimbingRecordSchema.parse({id:'problem',revision:1,kind,name:'Anti social',description:'',parentId:null,
 visibility:'PUBLIC',stage:'DEVELOPMENT_STARTED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
 sources:[],characteristics:[],media:[],establishment:[],grade:['PROBLEM','ROUTE','PITCH'].includes(kind)?{system:'Font',value:'Proj'}:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
const descent={id:'exit',kind:'DOWNCLIMB' as const,text:'Destrepe pela placa do lado direito.'};
describe('qualified climbing information',()=>{
 for(const fixture of INFORMATION_PARITY_FIXTURES)it(fixture.name,()=>{
  if(fixture.valid)expect(()=>validateCoreSourceClaim(fixture.kind,fixture.field,fixture.value)).not.toThrow();
  else expect(()=>validateCoreSourceClaim(fixture.kind,fixture.field,fixture.value)).toThrow();
 });
 it('keeps multiple observations and unknown values through canonical and editor/viewer reads',()=>{
  const value=CharacteristicMutationValueSchema.parse({key:'WALL_ANGLE',valueSchemaVersion:1,value:{observations:[
   {text:'Mostly slabs.',sourceId:'guide-a',types:['SLAB']},{text:'Steep upper wall.',sourceId:'guide-b'}]}});
  const current=record();current.characteristics=[value];current.information={schemaVersion:1,descents:[descent]};
  expect(newHumanRecord(current).record.characteristics).toEqual([value]);
  const read=ClimbingCharacteristicReadSchema.parse({...value,resolution:'DIRECT',sourceSubject:{kind:'PROBLEM',subjectId:'canonical:problem'}});
  expect(read.value).toEqual(value.value);
  expect(ClimbingCatalogCharacteristicSchema.parse({...value,resolution:'DIRECT'}).value).toEqual(value.value);
  const projected=new ClimbingExplorerIndex([{record:current,updatedAt:'2026-11-16T12:00:00Z'}],new Map(),'test').item(current.id);
  expect(projected?.details.information).toEqual(current.information);
  expect(JSON.parse(JSON.stringify(current)).information.descents[0]).toEqual(descent);
 });
 it('checks information ownership on source contribution and ordinary corrections',()=>{
  const problem=record(),{id,revision,...fields}=problem;
  const state=newSourceRecord(id,{key:'guide',revision:1,withdrawn:false,fields:{...fields,information:{schemaVersion:1,descents:[descent]}},claimIds:[]});
  expect(state.record.information?.descents).toEqual([descent]);
  const invalid={schemaVersion:1 as const,equipment:[{id:'bolts',component:'BOLTS' as const,text:'Good'}]};
  expect(()=>editRecord(state,{mutationId:randomUUID(),expectedRevision:state.record.revision,patch:{information:invalid},reset:[]})).toThrow(/equipment/);
 });
 it('removes unstated or withdrawn source information while retaining a human correction',()=>{
  const {id,revision,...fields}=record(),source={key:'rocksuite:guide',revision:1,withdrawn:false,
   fields:{...fields,information:{schemaVersion:1 as const,descents:[descent]}},claimIds:[]};
  const state=newSourceRecord(id,source);
  expect(contribute(state,{...source,revision:2,fields}).record.information).toBeUndefined();
  const withdrawn=contribute(state,{...source,revision:2,withdrawn:true});
  expect(withdrawn.record.information).toBeUndefined();
  expect(withdrawn.contributions[0]!.fields.information).toEqual(source.fields.information);
  const correction={schemaVersion:1 as const,descents:[{...descent,text:'Field observation: descend on the left.'}]};
  const corrected=editRecord(state,{mutationId:randomUUID(),expectedRevision:1,patch:{information:correction},reset:[]});
  expect(contribute(corrected,{...source,revision:2,withdrawn:true}).record.information).toEqual(correction);
 });
 it('edits one information group without dropping other groups or unrelated concurrent changes',()=>{
  const basis=record();basis.information={schemaVersion:1,descents:[descent],history:[{id:'fa',kind:'FIRST_ASCENT',text:'First ascent: Ana.'}]};
  const current={...basis,revision:2,name:'New name'};
  const edit=FieldEditSchema.parse({field:'INFORMATION',key:'descents',mutationId:randomUUID(),expectedRevision:1,value:[{...descent,text:'Descend to the right.'}]});
  const patch=fieldPatch(current,basis,edit);
  expect(patch.information?.history).toEqual(basis.information.history);
  expect(patch.information?.descents?.[0]?.text).toBe('Descend to the right.');
  expect(()=>fieldPatch({...current,information:{schemaVersion:1,descents:[]}},basis,edit)).toThrow(/changed/);
  expect(fieldValue({...basis,information:undefined},{field:'INFORMATION',key:'descents'})).toEqual([]);
 });
 it('keeps omitted information absent in old records and rejects new inferred statuses',()=>{
  const old=record();expect(Object.hasOwn(ClimbingRecordSchema.parse(old),'information')).toBe(false);
  for(const key of ['ASCENT_STATUS','FALL_EXPOSURE'])expect(CharacteristicMutationValueSchema.safeParse({key,valueSchemaVersion:1,value:{}}).success).toBe(false);
  expect(old.grade?.value).toBe('Proj');
 });
 it('limits related starts and finishes to another problem on the same physical boulder',()=>{
  const region={...record('REGION'),id:'region',grade:null},area={...record('AREA'),id:'area',grade:null,parentId:'region'},
   sector={...record('SECTOR'),id:'sector',grade:null,parentId:'area'},rock={...record('BOULDER'),id:'rock',grade:null,parentId:'sector'},
   otherRock={...rock,id:'other-rock'},related={...record(),id:'other-problem',parentId:'rock'},problem={...record(),parentId:'rock',
    characteristics:[CharacteristicMutationValueSchema.parse({key:'FINISH_RULE',valueSchemaVersion:1,value:{observations:[{text:'Finish as the neighbouring problem.',relatedClimbId:related.id}]}})]};
  const context=[region,area,sector,rock,otherRock];
  expect(()=>assertClimbingGraph([...context,related,problem])).not.toThrow();
  expect(()=>assertClimbingGraph([...context,{...related,parentId:'other-rock'},problem])).toThrow(/same rock/);
  expect(()=>assertClimbingGraph([...context,related,{...problem,id:related.id}])).toThrow();
  expect(()=>assertClimbingGraph([...context,problem])).toThrow(/FINISH_RULE/);
 });
 it('rewrites retained start and finish references when a problem identity is merged',()=>{
  const {id,revision,...fields}=record(),characteristic=CharacteristicMutationValueSchema.parse({key:'START_POSITION',valueSchemaVersion:1,
   value:{observations:[{text:'Same start as the neighbouring problem.',relatedClimbId:'old-problem'}]}});
  const source={key:'guide',revision:1,withdrawn:false,fields:{...fields,characteristics:[characteristic]},claimIds:[]};
  let state=newSourceRecord(id,source);
  state=editRecord(state,{mutationId:randomUUID(),expectedRevision:1,patch:{characteristics:[characteristic]},reset:[]});
  state=replaceRecordReferences(state,'old-problem','retained-problem');
  for(const values of [state.record.characteristics,state.corrections.characteristics,state.contributions[0]!.fields.characteristics]){
   expect(JSON.stringify(values)).toContain('retained-problem');expect(JSON.stringify(values)).not.toContain('old-problem');
  }
  const refreshed=contribute(state,{...state.contributions[0]!,revision:2});
  expect(JSON.stringify(refreshed.record.characteristics)).toContain('retained-problem');
 });
});
