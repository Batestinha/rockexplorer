import {describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {ClimbingEditorBrowseIndex} from '../src/climbing/editor-browse.js';
import {completeDelivery} from './fixtures/climb-delivery.js';
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,kind,parentId,revision:1,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:kind==='APPROACH'?'sector':null,parkingId:null,segmentIds:[],line:null});
}
function index(records:ClimbingRecord[],epoch='one'){
  return new ClimbingEditorBrowseIndex(new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-06T00:00:00.000Z'})),
    new Map([['old-region','region']]),epoch));
}
function fixture(){return [record('region','REGION'),record('nested','AREA','region'),record('sector','SECTOR','nested'),
  record('boulder','BOULDER','sector'),record('problem','PROBLEM','boulder'),record('other','PROBLEM','boulder')];}
describe('editor inventory reads the shared graph',()=>{
  it('lists imported climbs under their sector while selecting their physical rock, and finds unlocated climbs',()=>{
    const delivered=completeDelivery();
    const records=delivered.records.map(r=>ClimbingRecordSchema.parse({...r.fields,id:r.id,revision:r.revision}));
    const node=index(records).nodes({kind:'PROBLEM'}).find(n=>n.problemId==='climb')!;
    expect(node.path.map(p=>p.nodeId)).toEqual(['place:region','place:area','place:sector','problem:climb']);
    expect(node.mapPlaceId).toBe('rock');
    const unknown=record('unlocated','PROBLEM');unknown.name='Unknown location climb';
    unknown.climb={schemaVersion:1,sectorId:null,areaId:null,regionId:null,rockId:null,routeId:null,drawings:[],
      omissions:['photograph','line','location','sector','area','region'].map(element=>({element:element as 'photograph',
        reason:'Synthetic verified absence',sourceDocumentId:delivered.sourceDocumentId,sourceSha256:delivered.sourceSha256,
        assessmentId:delivered.assembly.id,evidenceSha256:delivered.sourceSha256}))};
    expect(index([unknown]).nodes({q:'Unknown location',kind:'PROBLEM'})).toMatchObject([{problemId:'unlocated',mapPlaceId:null}]);
  });
  it('retains regions and areas, unlocated landmarks, opaque IDs and an independent scouted stage',()=>{
    const records=fixture();records[3]!.stage='SCOUTED';records[3]!.name='Falésia';
    records.push(record('source:landmark','PLACE','nested'));
    expect(index(records).nodes({q:'falesia',stage:'SCOUTED'})).toMatchObject([{nodeId:'place:boulder',kind:'BOULDER',stage:'SCOUTED'}]);
    expect(index(records).nodes({kind:'BOULDER'})[0]?.path.map(p=>p.nodeId)).toEqual(['place:region','place:nested','place:sector','place:boulder']);
    expect(index(records).nodes({landmarks:'INCLUDE'}).find(n=>n.nodeId==='landmark:source:landmark')).toMatchObject({name:'source:landmark',parentNodeId:'place:nested'});
    expect(index(records).nodes({parentNodeId:'place:old-region'}).map(n=>n.nodeId)).toEqual(['place:nested']);
  });
  it('does not combine different problems or access from a different sector to satisfy a filter',()=>{
    const records=fixture(),problem=records[4]!,other=records[5]!;
    problem.characteristics=[{key:'HIGHBALL',valueSchemaVersion:1,value:{heightMetres:8}}];
    other.characteristics=[{key:'LANDING',valueSchemaVersion:1,value:{stars:3}}];
    const filters=[{key:'HIGHBALL'},{key:'LANDING',facetId:'stars',value:[3]}];
    expect(index(records).nodes({characteristicFilters:filters})).toEqual([]);
    problem.characteristics.push({key:'LANDING',valueSchemaVersion:1,value:{stars:3}});
    // An approach lives beside its sector under the area; it serves the sector it names.
    const second=record('second-sector','SECTOR','nested'),approach={...record('walk','APPROACH','nested'),sectorId:'second-sector'};
    approach.characteristics=[{key:'APPROACH_SAFETY',valueSchemaVersion:1,value:{stars:3}}];records.push(second,approach);
    const withAccess=[...filters,{key:'APPROACH_SAFETY',facetId:'stars',value:[3]}];
    expect(index(records).nodes({characteristicFilters:withAccess})).toEqual([]);
    approach.sectorId='sector';
    expect(index(records).nodes({characteristicFilters:withAccess}).map(n=>n.nodeId)).toEqual([
      'place:region','place:nested','place:sector','place:boulder','problem:problem']);
  });
  it('applies visibility-ready archive and busted filters before pagination and binds every cursor to the read epoch',()=>{
    const records=fixture();records[2]!.stage='ARCHIVED';
    const busted=record('aaa-busted','SEARCH_AREA');busted.stage='BUSTED';records.push(busted);
    const owner=index(records),first=owner.page({limit:1},digest);
    expect(first.nodes.map(n=>n.nodeId)).toEqual(['place:region']);
    const second=owner.page({limit:1,cursor:first.nextCursor},digest);
    expect(second.nodes.map(n=>n.nodeId)).toEqual(['place:nested']);expect(second.nextCursor).toBeNull();
    expect(owner.nodes({archive:'ARCHIVED'}).map(n=>n.nodeId)).toEqual(['place:sector','place:boulder','problem:other','problem:problem']);
    expect(owner.nodes({stage:'BUSTED'}).map(n=>n.nodeId)).toEqual(['place:aaa-busted']);
    expect(()=>owner.page({limit:1,q:'another',cursor:first.nextCursor},digest)).toThrow(/refresh/);
    expect(()=>index(records,'two').page({limit:1,cursor:first.nextCursor},digest)).toThrow(/refresh/);
    expect(owner.page({limit:1,cursor:first.continuations[0]},digest).nodes).toEqual(second.nodes);
  });
  it('keeps the existing photo branch and exact problem identity with current owner metadata',()=>{
    const records=fixture(),boulder=records[3]!,problem=records[4]!;
    boulder.media=[{id:'photo',assetId:'photo',kind:'PHOTO',revision:1,problemIds:[],capturedAt:'2026-10-01T12:00:00.000Z'}];
    problem.presentation={photoId:'photo',documentId:'drawing',mediaOrder:[],numberingRevision:1,numberingPending:false,stableCode:'A'};
    problem.grade={system:'HUECO',value:'V5'};problem.description='Current human correction';
    const nodes=index(records).nodes({parentNodeId:'photo:photo'});
    expect(nodes).toMatchObject([{nodeId:'problem:problem',parentNodeId:'photo:photo',photoId:'photo',grade:'HUECO V5',description:'Current human correction'}]);
    expect(nodes[0]!.path.at(-2)).toEqual({nodeId:'photo:photo',kind:'PHOTO',name:'Photo 2026-10-01'});
    expect(index(records).nodes({parentNodeId:'place:boulder'}).find(n=>n.photoId==='photo')?.hasChildren).toBe(true);
  });

  it('shows a grade a source printed without a system as its value alone',()=>{
    const records=fixture(),problem=records[4]!;
    problem.grade={system:'UNSPECIFIED',value:'7c'};
    const node=index(records).nodes({}).find(n=>n.problemId===problem.id);
    expect(node?.grade).toBe('7c');
  });
});
