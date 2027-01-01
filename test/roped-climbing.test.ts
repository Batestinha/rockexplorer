import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,assertClimbingGraph,type ClimbingRecord} from '../src/climbing/model.js';
import {newHumanRecord,editRecord,newSourceRecord,contribute,replaceRecordReferences} from '../src/climbing/record-state.js';
import {convertRouteGrade,frenchRouteRank} from '../src/climbing/route-grades.js';
import {emptyRopedClimb,emptyRouteStructure} from '../src/climbing/roped-model.js';
import {routeSummary,projectRopedRecord} from '../src/climbing/roped-records.js';
import {ClimbingExplorerIndex,ClimbingExplorerQuerySchema} from '../src/climbing/explorer.js';
import {ClimbingEditorPlacesIndex} from '../src/climbing/editor-places.js';
import {TopoPresentationSchema,presentationForMedia} from '../src/model.js';

const mutationId='11111111-1111-4111-8111-111111111111';
function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord{
 return ClimbingRecordSchema.parse({id,revision:1,kind,parentId,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
 spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],media:[],establishment:[],
 grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
}
function fixture(){const route={...record('route','ROUTE','cliff'),roped:{...emptyRopedClimb(),protectionStyle:'TRAD' as const},
 route:{...emptyRouteStructure(),pitchIds:['p1','p2'],pitchSequenceComplete:true}};
 const pitches=['p1','p2'].map((id,i)=>({...record(id,'PITCH','route'),roped:{...emptyRopedClimb(),lengthMetres:20+i*10},
 grade:{system:'French',value:i?'6b/6b+':'6a'},pitch:{schemaVersion:1 as const,startBelayId:null,endBelayId:null}}));
 const records=[record('region','REGION'),record('area','AREA','region'),record('sector','SECTOR','area'),record('cliff','CLIFF','sector'),route,...pitches];
 return {records,route,pitches,index:new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-11T00:00:00Z'})),new Map(),'1')};
}
describe('roped grade provenance',()=>{
 it.each([['YDS','5.10a','6a'],['UIAA','VII+','6b+/6c'],['Ewbank','12','3/4a'],['Saxon','VIIc','6a/6a+'],
  ['British','E1 5a','5b/6a'],['Norwegian','7','6c/6c+'],['Brazilian','IV','4c/5a']])('converts %s %s with a versioned range', (system,value,expected)=>{
   const converted=convertRouteGrade({system,value});expect(converted).toMatchObject({source:{system,value},status:'CONVERTED',french:{value:expected}});expect(converted.tableVersion).toBeTruthy();
 });
 it('retains protection qualifiers, unresolved systems and native French case',()=>{
  expect(convertRouteGrade({system:'YDS',value:'5.10a R'})).toMatchObject({french:{value:'6a'},qualifiers:['R']});
  expect(convertRouteGrade({system:'unspecified',value:'6A'})).toMatchObject({status:'UNRESOLVED',french:null});
  expect(convertRouteGrade({system:'French',value:'6B/B+'})).toMatchObject({status:'NATIVE',french:{value:'6b/6b+'}});
  // Older French and Iberian guides write French grades below 6 without letters, in arabic or Roman numerals.
  for(const [value,expected] of [['V+','5c'],['V','5a/5b'],['IV+','4c'],['IVº','4a/4b'],['III+','3+'],['5+','5c'],['IV+/V','4c/5b']] as const)
   expect(convertRouteGrade({system:'FRENCH',value})).toMatchObject({status:'NATIVE',french:{value:expected}});
  // Roman numerals alone never establish a scale, and other scales keep their own tables.
  expect(convertRouteGrade({system:'UNSPECIFIED',value:'V+'})).toMatchObject({status:'UNRESOLVED'});
  expect(convertRouteGrade({system:'FRENCH',value:'VI+'})).toMatchObject({status:'UNRESOLVED'});
  expect(convertRouteGrade({system:'FRENCH',value:'6a, V+'})).toMatchObject({status:'UNRESOLVED'});
  expect(convertRouteGrade({system:'BRITISH_ADJECTIVAL',value:'E1'})).toMatchObject({status:'UNRESOLVED',qualifiers:['E1']});
  expect(convertRouteGrade({system:'UIAA',value:'XIV'})).toMatchObject({status:'UNRESOLVED'});
 });
 it('normalizes climbs independently and restricts imported grade changes to source updates',()=>{
  const {id,revision,...fields}=record('route','ROUTE','cliff');fields.grade={system:'YDS',value:'5.9'};
  const claim={key:'source:route',revision:1,withdrawn:false,fields,claimIds:['claim']};let state=newSourceRecord(id,claim);
  expect(state.record.grade).toEqual({system:'French',value:'5b/5c'});expect(state.contributions[0]!.fields.grade).toEqual(fields.grade);
  expect(()=>editRecord(state,{mutationId,expectedRevision:1,patch:{grade:{system:'UIAA',value:'VII'}},reset:[]})).toThrow(/starting grade/);
  state=contribute(state,{...claim,revision:2,fields:{...fields,grade:{system:'French',value:'7a'}}});
  expect(()=>editRecord(state,{mutationId,expectedRevision:state.record.revision,patch:{},reset:['grade']})).toThrow(/starting grade/);
  expect(state.record.grade?.value).toBe('7a');
  expect(newHumanRecord({...fields,id:'boulder-problem',revision:0,kind:'PROBLEM',grade:{system:'UNSPECIFIED',value:'6b'}}).record.grade?.value).toBe('6B');
 });
});
describe('multi-pitch graph and authorized views',()=>{
 it('summarizes only recorded protection in the visible active cliff subtree',()=>{
  const {records}=fixture();
  const create=(rows:typeof records)=>new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-11-11T00:00:00Z'})),new Map(),'gear');
  const index=create(records);expect(index.item('cliff')!.details.protectionStyle).toBe('TRAD');
  const mixed=records.map(r=>r.id==='p2'?{...r,roped:{...r.roped!,protectionStyle:'SPORT' as const}}:r);
  const both=create(mixed);expect(both.item('cliff')!.details.protectionStyle).toBe('MIXED');
  expect(new ClimbingEditorPlacesIndex(both).place('cliff')!.protectionStyle).toBe('MIXED');
  expect(create(mixed.filter(r=>r.id!=='p2')).item('cliff')!.details.protectionStyle).toBe('TRAD');
  expect(create(mixed.map(r=>r.id==='p2'?{...r,stage:'ARCHIVED' as const}:r)).item('cliff')!.details.protectionStyle).toBe('TRAD');
  expect(create(records.filter(r=>!['route','p1','p2'].includes(r.id))).item('cliff')!.details.protectionStyle).toBe('UNKNOWN');
  // A cliff without routes yet shows the kinds of routes recorded when it was added (user, 2026-11-12).
  const bare=records.filter(r=>!['route','p1','p2'].includes(r.id));
  const details=(routeKinds:unknown)=>({schemaVersion:1,heightMetres:null,aspectDegrees:null,notes:'',routeKinds});
  const declared=(kinds:string[])=>create(bare.map(r=>r.id==='cliff'?ClimbingRecordSchema.parse({...r,cliff:details(kinds)}):r)).item('cliff')!.details.protectionStyle;
  expect(declared(['sport'])).toBe('SPORT');expect(declared(['trad','multipitch'])).toBe('TRAD');
  expect(declared(['sport','trad'])).toBe('MIXED');expect(declared(['multipitch'])).toBe('UNKNOWN');expect(declared([])).toBe('UNKNOWN');
  // Gear recorded on its routes outranks what the cliff said.
  expect(create(records.map(r=>r.id==='cliff'?ClimbingRecordSchema.parse({...r,cliff:details(['sport'])}):r)).item('cliff')!.details.protectionStyle).toBe('TRAD');
  const cliff=bare.find(r=>r.id==='cliff')!;
  expect(()=>ClimbingRecordSchema.parse({...cliff,cliff:details(['sport','sport'])})).toThrow();
  expect(()=>ClimbingRecordSchema.parse({...cliff,cliff:details(['ice'])})).toThrow();
  // Records written before the field existed still read.
  expect(ClimbingRecordSchema.parse({...cliff,cliff:{schemaVersion:1,heightMetres:null,aspectDegrees:null,notes:''}}).cliff?.routeKinds).toBeUndefined();
 });

 it('withdraws source-only roped assertions while retaining identity and corrections',()=>{
  const {id,revision,...fields}=fixture().route;
  const claim={key:'source:route',revision:1,withdrawn:false,fields,claimIds:['source-revision']};
  let state=newSourceRecord(id,claim);
  state=editRecord(state,{mutationId,expectedRevision:state.record.revision,patch:{description:'Field correction'},reset:[]});
  state=contribute(state,{...claim,revision:2,withdrawn:true});
  expect(state.record.id).toBe(id);expect(state.record.description).toBe('Field correction');
  expect(state.record.roped).toBeUndefined();expect(state.record.route).toBeUndefined();expect(state.record.gradeConversion).toBeUndefined();
 });

 it('keeps pitch order, checks shared ownership and derives only complete summaries',()=>{
  const {records,route,pitches}=fixture();expect(()=>assertClimbingGraph(records)).not.toThrow();
  expect(routeSummary(route,id=>records.find(r=>r.id===id))).toMatchObject({complete:true,pitchCount:2,lengthMetres:50,grade:{value:'6b/6b+'},gradeDerived:true});
  const variant={...route,id:'variant',route:{...route.route,variantOfId:route.id,pitchIds:['p2','p1']}};
  expect(()=>assertClimbingGraph([...records,variant])).not.toThrow();
  expect(()=>assertClimbingGraph([...records,{...variant,parentId:'sector'}])).toThrow(/same cliff/);
  expect(()=>assertClimbingGraph(records.map(r=>r.id==='p1'?{...r,pitch:{schemaVersion:1,startBelayId:'missing',endBelayId:null}}:r))).toThrow(/belay/);
  expect(routeSummary({...route,route:{...route.route,pitchSequenceComplete:false}},id=>pitches.find(p=>p.id===id))).toMatchObject({lengthMetres:null,grade:null});
 });
 it('never promotes a conditional pitch or replaces an explicit absence with a pitch grade',()=>{
  const {route,pitches}=fixture();
  const information=(baseline:ClimbingRecord['grade']):NonNullable<ClimbingRecord['information']>=>({schemaVersion:1,
   gradeApplications:[{id:'decision',sourceId:'guide',evidenceIds:['entry'],text:'Variants',baseline,unconditional:null,
    options:baseline?[{condition:'Alternate finish',grade:'BASELINE'}]:[]}]});
  const lookup=(id:string)=>pitches.find(p=>p.id===id);
  expect(routeSummary({...route,information:information(null)},lookup)).toMatchObject({grade:null,gradeDerived:false,lengthMetres:50});
  expect(routeSummary(route,id=>{
   const p=lookup(id);return p?.id==='p1'?{...p,information:information(p.grade)}:p;
  })).toMatchObject({grade:null,gradeDerived:false,lengthMetres:50});
 });
 it('does not leak a hidden pitch or manufacture a complete length or grade',()=>{
  const {records,route}=fixture(),readable=records.filter(r=>r.id!=='p2');
  const projected=projectRopedRecord({...route,route:{...route.route,statedPitchCount:2}},new Set(readable.map(r=>r.id)));
  expect(projected.route).toMatchObject({pitchIds:['p1'],pitchSequenceComplete:false,statedPitchCount:null});
  const index=new ClimbingExplorerIndex(readable.map(record=>({record,updatedAt:'2026-11-11T00:00:00Z'})),new Map(),'2');
  expect(index.item('route')!.details).toMatchObject({pitchCount:null,gradeValue:null,lengthMetres:null});
  expect(JSON.stringify(index.snapshot({kind:'ROUTE'}))).not.toContain('p2');
 });
 it('includes ordered pitches in filtered offline downloads and filters on the lower French bound',()=>{
  const {index}=fixture();expect(index.snapshot({kind:'ROUTE'}).items.map(i=>i.id)).toEqual(['area','cliff','p1','p2','region','route','sector']);
  expect(index.page({kind:'ROUTE',discipline:'ROPED',protectionStyle:'TRAD',minimumGrade:'6b',maximumGrade:'6b',minimumPitches:2}).total).toBe(1);
  expect(index.page({kind:'ROUTE',discipline:'ROPED',minimumGrade:'6b+'}).total).toBe(0);
  expect(ClimbingExplorerQuerySchema.safeParse({minimumGrade:'6a'}).success).toBe(false);
  expect(frenchRouteRank('6b/6c')).toBe(frenchRouteRank('6b'));
  const workspace=new ClimbingEditorPlacesIndex(index).workspace();expect(workspace.places.some(p=>p.kind==='CLIFF')).toBe(true);
  expect(workspace.ropedClimbs.map(p=>p.record.kind)).toEqual(['ROUTE','PITCH','PITCH']);
 });
 it('binds typed topo identities and versions to the rendered bytes',()=>{
  const id='11111111-1111-4111-8111-111111111111';
  const v2={schemaVersion:2,photoId:id,documentId:id,revisionId:id,sha256:'a'.repeat(64),routes:[{problemId:'p1',climb:{id:'p1',kind:'PITCH'},number:1,color:'#ffffff',labelDrawn:true,name:null,grade:null}]};
  expect(TopoPresentationSchema.safeParse(v2).success).toBe(true);
  expect(TopoPresentationSchema.safeParse({...v2,routes:[{...v2.routes[0],climb:{id:'route',kind:'ROUTE'}}]}).success).toBe(false);
  expect(presentationForMedia({id,kind:'TOPO',status:'READY',revisionId:id,sha256:'b'.repeat(64),attribution:''},v2)).toBeUndefined();
 });
});
