import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {planUnverifiedImportRetirement} from '../src/retire-unverified-imports.js';
import {newSourceRecord,newHumanRecord,editRecord,type RecordState} from '../../../dist/climbing/record-state.js';
import type {ClimbingRecord,RecordFields} from '../../../dist/climbing/model.js';
import {emptySourceFields} from '../src/source-record.js';

const source=randomUUID(),other=randomUUID();
function legacy(id:string,kind:ClimbingRecord['kind'],parentId:string|null,extra:Partial<RecordFields>={},key=`climbing_ingest:${source}:${id}`){
  const fields={...emptySourceFields(kind,id),parentId,sources:[{sourceId:source,subjectId:randomUUID()}],...extra};
  return newSourceRecord(id,{key,revision:1,withdrawn:false,fields,claimIds:[]});
}
function graph(states:RecordState[]){return new Map(states.map(s=>[s.record.id,s]));}

describe('retiring the older pipeline\'s unverified imports',()=>{
  it('hides incomplete climbs, withdraws unchecked geometry, releases unused context and keeps what people and the producer use',()=>{
    const states=[legacy('region','REGION',null),legacy('area','AREA','region'),legacy('sector','SECTOR','area'),legacy('rock','BOULDER','sector'),
      legacy('climb','PROBLEM','rock',{climb:{schemaVersion:1,sectorId:'sector',areaId:'area',regionId:'region',rockId:'rock',routeId:null,
        ownership:'ROCK',omissions:[],drawings:[]}}),
      legacy('walk','PATH_SEGMENT','area',{line:{type:'LineString',coordinates:[[-9.4,38.7],[-9.41,38.71]]}},`source_access:${'e'.repeat(64)}`),
      legacy('approach','APPROACH','area',{sectorId:'sector',segmentIds:['walk']}),
      legacy('directions','APPROACH','area',{sectorId:'sector',description:'Follow the river'}),
      // A second sector keeps a person's boulder: that sector and its ancestors stay.
      legacy('kept-sector','SECTOR','area'),
      {...newHumanRecord({...emptySourceFields('BOULDER','Person'),id:'person-rock',revision:1,parentId:'kept-sector'})},
      legacy('kept-directions','APPROACH','area',{sectorId:'kept-sector',description:'Walk up from the beach'}),
    ];
    const plan=planUnverifiedImportRetirement(graph(states),randomUUID()),category=new Map(plan.entries.map(e=>[e.id,e.category]));
    expect(category.get('climb')).toBe('climbsHeld');
    expect(plan.changed.get('climb')!.pendingCompletion).toBeDefined();expect(plan.changed.get('climb')!.record.stage).toBe('ARCHIVED');
    expect(category.get('approach')).toBe('approachesWithdrawn');expect(category.get('walk')).toBe('segmentsWithdrawn');
    expect(category.get('rock')).toBe('containersReleased');expect(category.get('sector')).toBe('containersReleased');
    expect(category.get('directions')).toBe('accessReleased');
    for(const id of ['kept-sector','area','region','person-rock','kept-directions'])expect(plan.changed.has(id)).toBe(false);
    expect([...plan.changed.values()].every(s=>s.record.stage==='ARCHIVED')).toBe(true);
    expect(plan.bySource[source]).toMatchObject({climbsHeld:1,approachesWithdrawn:1,segmentsWithdrawn:1,containersReleased:2,accessReleased:1});
  });
  it('keeps geometry people edited and the producer\'s rocksuite climbs; a drawn line without its owner publication is not complete',()=>{
    const sha='a'.repeat(64);
    const complete=legacy('done','PROBLEM','rock',{spatial:{point:{type:'Point',coordinates:[-9.4,38.7]},footprint:null,precision:'APPROXIMATE',
      horizontalUncertaintyMetres:20,evidenceIds:['e']},
      media:[{id:'photo',assetId:'photo',kind:'PHOTO',provider:'CATALOG',status:'READY',sha256:sha,revision:1,byteSize:10,mimeType:'image/jpeg',problemIds:[],
        publication:undefined} as unknown as RecordFields['media'][number]],
      climb:{schemaVersion:1,sectorId:'sector',areaId:'area',regionId:'region',rockId:'rock',routeId:null,ownership:'ROCK',omissions:[],
        drawings:[{photoId:'photo',photoSha256:sha,points:[{x:.1,y:.9},{x:.6,y:.1}]}]}});
    let edited=legacy('edited-walk','PATH_SEGMENT','area',{line:{type:'LineString',coordinates:[[-9.4,38.7],[-9.41,38.71]]}});
    edited=editRecord(edited,{mutationId:randomUUID(),expectedRevision:edited.record.revision,patch:{name:'The coastal path'},reset:[]});
    const producer=newSourceRecord('v2-climb',{key:`rocksuite:${other}:v2-climb`,revision:1,withdrawn:false,
      fields:{...emptySourceFields('PROBLEM','v2'),parentId:'rock',sources:[{sourceId:other,subjectId:randomUUID()}]},claimIds:[]});
    const states=[legacy('region','REGION',null),legacy('area','AREA','region'),legacy('sector','SECTOR','area'),legacy('rock','BOULDER','sector'),
      complete,edited,producer];
    const plan=planUnverifiedImportRetirement(graph(states),randomUUID());
    expect(plan.changed.has('v2-climb')).toBe(false);expect(plan.changed.has('edited-walk')).toBe(false);
    expect(plan.entries.find(e=>e.id==='done')?.category).toBe('climbsHeld');
    expect(plan.protectedHumanEdited).toEqual(['edited-walk']);
    // The producer's climb keeps its rock and ancestry visible.
    for(const id of ['rock','sector','area','region'])expect(plan.changed.has(id)).toBe(false);
  });
  it('archives the owner\'s extension on an imported approach and drops it from the walk',()=>{
    const ext:RecordState={record:{...emptySourceFields('PATH_SEGMENT','Generated end'),id:'ext',revision:1,parentId:'area',
      line:{type:'LineString',coordinates:[[-9.41,38.71],[-9.42,38.72]]}} as ClimbingRecord,createdByHuman:false,generatedByOwner:true,
      contributions:[],corrections:{},derivations:{stage:'DEVELOPMENT_ADVANCED'}};
    const approach=newSourceRecord('v2-approach',{key:`rocksuite:${other}:v2-approach`,revision:1,withdrawn:false,
      fields:{...emptySourceFields('APPROACH','Walk'),parentId:'area',sectorId:'sector',segmentIds:[],sources:[{sourceId:other,subjectId:randomUUID()}]},claimIds:[]});
    approach.derivations={approachTerminal:{outcome:'EXTENDED',cut:null,route:'OSM',gapMetres:12,extensionId:'ext',outlineSha256:'b'.repeat(64)}};
    const plan=planUnverifiedImportRetirement(graph([approach,ext]),randomUUID());
    expect(plan.changed.get('ext')!.record.stage).toBe('ARCHIVED');
    expect(plan.changed.get('v2-approach')!.derivations?.approachTerminal).toBeUndefined();
    expect(plan.changed.get('v2-approach')!.contributions).toEqual(approach.contributions);
  });
});
