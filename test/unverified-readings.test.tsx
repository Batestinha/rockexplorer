import {createHash} from 'node:crypto';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,it,expect,vi} from 'vitest';
import {validateCurrentClimbDelivery,ClimbRulesRefusal,RockSuiteClimbDeliverySchema} from '../src/climbing/climb-delivery.js';
import {contribute,newSourceRecord,editRecord,confirmRecord,resolveRecordState,ClimbingCommandSchema,CoreConflict,type RecordState} from '../src/climbing/record-state.js';
import {sha256Hex,deriveVerification,fieldVerification,pathKey,unverifiedPathIssue,type StoredUnverifiedReading} from '../src/climbing/unverified.js';
import {ClimbingRecordSchema,EditableRecordFieldsSchema,type ClimbingRecord} from '../src/climbing/model.js';
type ClimbingRecordKind=ClimbingRecord['kind'];
import {RecordViewV2Schema} from '../src/climbing/record-view.js';
import {preparedDelivery} from './fixtures/climb-delivery.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {RecordDetails} from '../src/RecordDetails.js';
import {ListView} from '../src/ListView.js';
import {hierarchyFeatures} from '../src/map/hierarchy-features.js';
import {installPlaceLayers} from '../src/map/place-layers.js';
import {accessLineFeatures} from '../src/map/access-presentation.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {ClimbingEditorBrowseIndex} from '../src/climbing/editor-browse.js';
import {ClimbingEditorPlacesIndex} from '../src/climbing/editor-places.js';

// Unverified readings, 2.6.0 (user decision 2026-11-20, "hold until marked"; docs/rocksuite-unverified-readings.md).
const refusal=(p:unknown)=>{try{validateCurrentClimbDelivery(p);}catch(error){
  expect(error).toBeInstanceOf(ClimbRulesRefusal);return (error as ClimbRulesRefusal).reason;}return undefined;};
const SOURCE='4f643465-c4a3-40e7-9366-c5afbcea65b8',OTHER='9e7d1c2a-0b6f-4f3e-8a5d-2c1b0a9f8e7d';
const since='2026-11-21T10:00:00.000Z';
const mark=(field:string,reason:'SETTLED_UNREVIEWED'|'DOUBTFUL'='DOUBTFUL',key?:string,note?:string):StoredUnverifiedReading=>
  ({field,...(key?{key}:{}),reason,...(note?{note}:{}),since});
function problem(fields:Record<string,unknown>={},source=SOURCE){
  return {...emptySourceFields('PROBLEM','Tsunami'),stage:'DEVELOPMENT_ADVANCED' as const,grade:{system:'Font',value:'6A'},
    sources:[{sourceId:source,subjectId:'climb'}],...fields} as ReturnType<typeof emptySourceFields>;
}
function imported(unverified?:StoredUnverifiedReading[],fields:Record<string,unknown>={}):RecordState{
  return newSourceRecord('climb',{key:`rocksuite:${SOURCE}:climb`,revision:1,withdrawn:false,fields:problem(fields),claimIds:[],...(unverified?{unverified}:{})});
}

describe('sha256Hex: the confirmation hash, the same in the browser and the owner',()=>{
  it('matches node:crypto on empty, ASCII, Portuguese and every padding boundary',()=>{
    const samples=['','abc','Não verificado · 1 de 3 estrelas','€',...[55,56,63,64,65,119,120,1000].map(n=>'x'.repeat(n))];
    for(const text of samples)expect(sha256Hex(text)).toBe(createHash('sha256').update(text,'utf8').digest('hex'));
  });
});

describe('delivery: a record marks the fields it delivers unverified',()=>{
  it('accepts markable, stated paths on v2 and names the rule it refuses',()=>{
    const p=preparedDelivery(),climb=p.records.find(r=>r.id==='climb')!;
    climb.fields.grade={system:'Font',value:'6A'};climb.fields.description='Hazards: loose block.';
    climb.unverified=[{field:'grade',reason:'SETTLED_UNREVIEWED'},{field:'description',reason:'DOUBTFUL',note:'Hazards paragraph: block size unclear'},
      {field:'climb',key:'locationHint',reason:'DOUBTFUL'}];
    climb.fields.climb!.locationHint={description:'Left of the arête',evidenceIds:climb.evidenceIds};
    expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(true);
    expect(refusal(p)).toBeUndefined();
    climb.unverified=[{field:'spatial',reason:'DOUBTFUL'}];expect(refusal(p)).toBe('unverified_field_not_markable');
    climb.unverified=[{field:'characteristics',reason:'DOUBTFUL'}];expect(refusal(p)).toBe('unverified_field_not_markable');
    climb.unverified=[{field:'name',key:'x',reason:'DOUBTFUL'}];expect(refusal(p)).toBe('unverified_field_not_markable');
    climb.unverified=[{field:'characteristics',key:'QUALITY',reason:'DOUBTFUL'}];expect(refusal(p)).toBe('unverified_field_not_stated');
    climb.unverified=[{field:'grade',reason:'DOUBTFUL'},{field:'grade',reason:'SETTLED_UNREVIEWED'}];expect(refusal(p)).toBe('unverified_path_repeated');
  });
  it('refuses a source-stated verification: only the owner writes it',()=>{
    const p=preparedDelivery(),climb=p.records.find(r=>r.id==='climb')!;
    (climb.fields as Record<string,unknown>).verification={unverified:[{field:'name',reason:'DOUBTFUL',sourceIds:[SOURCE],since}]};
    expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(false);
    expect(EditableRecordFieldsSchema.shape).not.toHaveProperty('verification');
  });
  it('keeps geometry, position and identity outside the markable field list',()=>{
    for(const field of ['line','pathSections','spatial','establishment','parentId','kind','media','sources','route','pitch'])
      expect(unverifiedPathIssue({field})).toBe('unverified_field_not_markable');
    for(const path of [{field:'name'},{field:'grade'},{field:'characteristics',key:'QUALITY'},{field:'information',key:'history'},
      {field:'roped',key:'gearNotes'},{field:'cliff',key:'routeKinds'},{field:'climb',key:'locationHint'}])expect(unverifiedPathIssue(path)).toBeUndefined();
    for(const key of ['drawings','ownership','sectorId','routeId'])
      expect(unverifiedPathIssue({field:'climb',key})).toBe('unverified_field_not_markable');
  });
  it('admits only the rock relationship path and refuses it outside a Rules 8 marked publication',()=>{
    const path={field:'climb',key:'rockId'};
    expect(unverifiedPathIssue(path)).toBeUndefined();
    for(const rulesVersion of [5,6,7,8]){
      const p=preparedDelivery(),climb=p.records.find(row=>row.id===p.climbId)!;
      const rock=p.records.find(row=>row.id===climb.fields.climb!.rockId)!;
      const evidenceId=climb.evidenceIds[0]!;
      rock.fields.kind='CLIFF';
      rock.evidenceIds.push(evidenceId);
      climb.unverified=[{...path,reason:'DOUBTFUL',evidenceIds:[evidenceId]}];
      p.assembly.rulesVersion=rulesVersion;
      p.assembly.humanReview='REQUIRED';
      expect(refusal(p)).toBe('marked_cliff_placement_invalid');
    }
  });
});

describe('the owner marks a shown value only while it is the unverified reading',()=>{
  it('marks the grade and name a source delivered unverified, with its source and since',()=>{
    const r=imported([mark('grade','SETTLED_UNREVIEWED'),mark('name','DOUBTFUL',undefined,'printed Tsunami or Tsunarni')]).record;
    expect(r.verification?.unverified.map(e=>[pathKey(e),e.reason,e.sourceIds,e.since])).toEqual([
      ['grade','SETTLED_UNREVIEWED',[SOURCE],since],['name','DOUBTFUL',[SOURCE],since]]);
    expect(fieldVerification(r,'name')?.note).toBe('printed Tsunami or Tsunarni');
    expect(ClimbingRecordSchema.safeParse(r).success).toBe(true);
    expect(imported().record.verification).toBeUndefined();
  });
  it('clears when a person corrects the field, or an independent source states the same value unmarked',()=>{
    const marked=imported([mark('name'),mark('description')],{description:'Sit start.'});
    const edited=editRecord(marked,{mutationId:'6f0c2b7e-0e43-4c55-9c39-1d0b0e7a4f10',expectedRevision:marked.record.revision,patch:{name:'Tsunami (sit)'},reset:[]});
    expect(edited.record.verification?.unverified.map(pathKey)).toEqual(['description']);
    const agreed=contribute(marked,{key:`rocksuite:${OTHER}:climb`,revision:1,withdrawn:false,fields:problem({description:'Sit start.'},OTHER),claimIds:[]});
    expect(agreed.record.verification).toBeUndefined();
    expect(fieldVerification(agreed.record,'description')).toBeUndefined();
    expect(fieldVerification(agreed.record,'name')).toBeUndefined();
  });
  it('does not mark a value another reading supplies, nor a vote-established grade',()=>{
    // Conflicting sources keep the value already shown: the marked reading arrives second and is not what people see.
    const first=newSourceRecord('climb',{key:`rocksuite:${OTHER}:climb`,revision:1,withdrawn:false,fields:problem({description:'Stand start.'},OTHER),claimIds:[]});
    const other=contribute(first,{key:`rocksuite:${SOURCE}:climb`,revision:1,withdrawn:false,fields:problem({description:'Sit start.'}),claimIds:[],unverified:[mark('description')]});
    expect(other.record.description).toBe('Stand start.');expect(fieldVerification(other.record,'description')).toBeUndefined();
    const voted={...imported([mark('grade')]),ratingAuthority:{gradeEverEstablished:true,qualityEverEstablished:false,grade:{lower:'6B',upper:'6B',voters:5},quality:null}};
    expect(resolveRecordState(voted).ratings?.grade.status).toBe('CONSENSUS');expect(resolveRecordState(voted).verification).toBeUndefined();
  });
  it('marks a source quality as the stars people see, on its characteristic path',()=>{
    const state=imported([mark('characteristics','DOUBTFUL','QUALITY')],{characteristics:[{key:'QUALITY',valueSchemaVersion:1,value:{stars:1,outOf:3}}]});
    expect(state.record.ratings?.quality.status).toBe('SOURCE');
    expect(fieldVerification(state.record,'characteristics','QUALITY')?.reason).toBe('DOUBTFUL');
  });
  it('Rockdev CONFIRM clears a mark for exactly that value; a changed value is marked again',()=>{
    const state=imported([mark('grade')]);
    expect(()=>confirmRecord(state,{expectedRevision:state.record.revision+1,paths:[{field:'grade'}]},'actor','2026-11-21T11:00:00Z')).toThrow(CoreConflict);
    expect(()=>confirmRecord(state,{expectedRevision:state.record.revision,paths:[{field:'name'}]},'actor','2026-11-21T11:00:00Z')).toThrow(/Only a shown unverified value/u);
    const confirmed=confirmRecord(state,{expectedRevision:state.record.revision,paths:[{field:'grade'}]},'actor','2026-11-21T11:00:00Z');
    expect(confirmed.record.verification).toBeUndefined();
    expect(confirmed.confirmations).toEqual([expect.objectContaining({field:'grade',actorId:'actor'})]);
    const redelivered=contribute(confirmed,{key:`rocksuite:${SOURCE}:climb`,revision:2,withdrawn:false,fields:problem(),claimIds:[],unverified:[mark('grade')]});
    expect(redelivered.record.verification).toBeUndefined();
    const changed=contribute(confirmed,{key:`rocksuite:${SOURCE}:climb`,revision:2,withdrawn:false,fields:problem({grade:{system:'Font',value:'6B'}}),claimIds:[],unverified:[mark('grade')]});
    expect(fieldVerification(changed.record,'grade')).toBeDefined();
    expect(ClimbingCommandSchema.safeParse({operation:'CONFIRM',id:'climb',expectedRevision:1,paths:[{field:'grade'}]}).success).toBe(true);
  });
  it('a re-delivery without the path clears it, and an archived record carries no mark',()=>{
    const state=imported([mark('name')]);
    const verified=contribute(state,{key:`rocksuite:${SOURCE}:climb`,revision:2,withdrawn:false,fields:problem(),claimIds:[]});
    expect(verified.record.verification).toBeUndefined();
    expect(deriveVerification({record:{...state.record,stage:'ARCHIVED'},claims:[{key:'k',sourceId:SOURCE,fields:problem(),unverified:[mark('name')]}],corrections:{}})).toBeUndefined();
  });
});

describe('presentation: the same "Não verificado" wherever a marked value is shown',()=>{
  const record=imported([mark('grade','SETTLED_UNREVIEWED'),mark('description','DOUBTFUL',undefined,'Hazards paragraph: block size unclear')],{description:'Hazards: loose block.'}).record;
  const view=RecordViewV2Schema.parse({contract:'rocksuite.record-view.v2',record,media:[],ancestors:[],counts:{climbs:0,problems:0,routes:0,pitches:0},
    credits:[],children:[{id:'child',name:'Onda',kind:'PROBLEM',grade:'6A',verification:record.verification}],access:[],
    capabilities:{editFactsIn:'ROCKDEV',voteIn:'ROCKDB',editStartingGrade:false,editQuality:false},unresolvedSourceFields:[],possibleDuplicates:[]});
  const html=(section:string,shown=view)=>renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="pt-PT"><RecordDetails view={shown} section={section} imageUrl={()=>undefined}/></ExplorerProvider>);
  // 2.7.0: a climb lists no child climbs of its own; its rock lists them, with the same marks.
  const rock=RecordViewV2Schema.parse({...view,record:ClimbingRecordSchema.parse({id:'rock',kind:'BOULDER',parentId:null,revision:1,name:'Ponta',description:'',
    visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null})});
  it('summarises and tags the grade and description in the details, in Portuguese',()=>{
    const overview=html('details');
    expect(overview).toContain('Alguns dados não estão verificados: Descrição, Grau');
    expect(overview).toContain('data-unverified-field="grade"');expect(overview).toContain('data-unverified-field="description"');
    expect(overview).toContain('Descrição · Não verificado');
  });
  it('tags a listed child\'s grade, and lists why with the producer note in the sources',()=>{
    expect(html('climbing',rock)).toContain('Grau · Não verificado');
    const sources=html('sources');
    expect(sources).toContain('Leituras não verificadas');expect(sources).toContain('O Rockingest não conseguiu confirmar esta leitura no guia');
    expect(sources).toContain('Hazards paragraph: block size unclear');
  });
  it('tags a list row\'s grade and suffixes a map label whose name is unverified',()=>{
    const node={id:'climb',parentId:null,name:'Tsunami',kind:'PROBLEM',path:[],updatedAt:since,grade:'6A',mapTargetId:null,mediaTargetId:null,
      hasChildren:false,matched:true,verification:record.verification};
    const list=renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="pt-PT"><ListView nodes={[node]} mode="flat" sort="path" onOpen={()=>undefined}
      onMode={()=>undefined} onSort={()=>undefined} loading={false}/></ExplorerProvider>);
    expect(list).toContain('Grau · Não verificado');
    const features=hierarchyFeatures([{placeId:'s',parentPlaceId:null,kind:'BOULDER',name:'Ponta',lifecycle:'DEVELOPMENT_ADVANCED',
      location:{type:'Point',coordinates:[-9.4,38.7]},unverifiedName:true}] as never,undefined,19,()=>({priority:1,color:'#000',iconId:'x'}));
    expect(features.features[0]!.properties).toMatchObject({unverified:true,name:'Ponta'});
    const layers:Record<string,unknown>[]=[];
    const map={getLayer:()=>undefined,addLayer:(layer:Record<string,unknown>)=>layers.push(layer),addSource:()=>undefined,getSource:()=>undefined,
      on:()=>undefined,off:()=>undefined,hasImage:()=>false,addImage:()=>undefined,getStyle:()=>({})} as never;
    vi.stubGlobal('window',{devicePixelRatio:1});
    try {
      installPlaceLayers(map,features,'Não verificado');
    } finally {
      vi.unstubAllGlobals();
    }
    const label=layers.find(l=>l.id==='rockdev-place-labels') as {layout:Record<string,unknown>}|undefined;
    expect(JSON.stringify(label?.layout['text-field'])).toContain('Não verificado');
  });
});

describe('2.6.1: Rockdev rows and places, and access labels, carry the name mark (032a79, 2026-11-20)',()=>{
  const verification={unverified:[{field:'name' as const,reason:'DOUBTFUL' as const,sourceIds:[SOURCE],since}]};
  const base=(id:string,kind:ClimbingRecordKind,parentId:string|null)=>ClimbingRecordSchema.parse({id,kind,parentId,revision:4,name:id,description:'',
    visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:kind==='BOULDER'?{type:'Point',coordinates:[-9,38]}:null,footprint:null,
      precision:kind==='BOULDER'?'APPROXIMATE':'UNKNOWN',horizontalUncertaintyMetres:kind==='BOULDER'?30:null,evidenceIds:kind==='BOULDER'?['e']:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
  const rows=()=>{const boulder={...base('boulder','BOULDER','sector'),verification};
    return [base('region','REGION',null),base('area','AREA','region'),base('sector','SECTOR','area'),boulder,{...base('plain','BOULDER','sector')}];};
  const explorer=()=>new ClimbingExplorerIndex(rows().map(record=>({record,updatedAt:since})),new Map(),'epoch');
  it('the editor browse node carries the record\'s marks; an unmarked one carries none',()=>{
    const nodes=new ClimbingEditorBrowseIndex(explorer()).nodes({kind:'BOULDER'});
    expect(nodes.find(n=>n.placeId==='boulder')?.verification).toEqual(verification);
    expect(nodes.find(n=>n.placeId==='plain')).not.toHaveProperty('verification');
  });
  it('the editor place says its name is unverified',()=>{
    const places=new ClimbingEditorPlacesIndex(explorer());
    expect(places.place('boulder')).toMatchObject({unverifiedName:true});
    expect(places.place('plain')).not.toHaveProperty('unverifiedName');
  });
  it('an approach line and its label say a marked name is unverified, before any other suffix',()=>{
    const line={id:'a',name:'Acesso Tsunami',coordinates:[[0,0],[1,1]] as [number,number][],unverifiedName:true};
    expect(accessLineFeatures(line,'Não verificado')[0]!.properties).toMatchObject({label:'Acesso Tsunami · Não verificado',unverifiedName:true});
    expect(accessLineFeatures({...line,obsolete:true},'Não verificado','Obsoleto')[0]!.properties!.label).toBe('Acesso Tsunami · Não verificado · Obsoleto');
    expect(accessLineFeatures({...line,unverifiedName:false})[0]!.properties!.label).toBe('Acesso Tsunami');
  });
});
