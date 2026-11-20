import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {contribute,editRecord,newSourceRecord,type Contribution} from '../src/climbing/record-state.js';
import type {RecordFields} from '../src/climbing/model.js';
import {validateCurrentClimbDelivery,ClimbRulesRefusal} from '../src/climbing/climb-delivery.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';
import {preparedDelivery} from './fixtures/climb-delivery.js';

// Guide drawings at the owner (2.7.1, user 2026-11-20): the guide's drawn topo, read-only, never editable.
const SOURCE='3e3a3f0c-5a1e-4c4f-9a65-2b7b5f6f1a01',DOCUMENT='3e3a3f0c-5a1e-4c4f-9a65-2b7b5f6f1a02';
const sha=(c:string)=>c.repeat(64);
const drawing=(id:string,problemIds:string[],digest='d',sourceId=SOURCE,sourceDocumentId=DOCUMENT):RecordFields['media'][number]=>({
  id,kind:'GUIDE_DRAWING',assetId:id,revision:1,problemIds,provider:'CATALOG',sha256:sha(digest),byteSize:1000,mimeType:'image/jpeg',status:'READY',
  source:{sourceId,sourceDocumentId,mapId:'fig-12',page:12,role:'FIGURE',crop:[0.1,0.1,0.5,0.5],order:0}});
const photo:RecordFields['media'][number]={id:'photo',kind:'PHOTO',assetId:'photo',revision:1,problemIds:[],provider:'CATALOG',
  sha256:sha('a'),byteSize:1000,mimeType:'image/jpeg',status:'READY'};
const rock=(media:RecordFields['media'],revision=1):Contribution=>({key:`rocksuite:${SOURCE}:rock`,revision,withdrawn:false,claimIds:[],
  fields:{...emptySourceFields('BOULDER','Rock'),parentId:'sector',sources:[{sourceId:SOURCE,subjectId:'rock'}],media}});
const edit=(state:ReturnType<typeof newSourceRecord>,media:RecordFields['media'])=>
  editRecord(state,{mutationId:randomUUID(),expectedRevision:state.record.revision,patch:{media},reset:[]});

describe('guide drawings are read-only for people',()=>{
  it('refuses adding, changing or removing one, and allows hiding it',()=>{
    const state=newSourceRecord('rock',rock([photo,drawing('g1',['p1'])]));
    expect(()=>edit(state,[photo])).toThrow(/guide drawing is the guide's original/u);
    expect(()=>edit(state,[photo,drawing('g1',['p1','p2'])])).toThrow(/guide drawing is the guide's original/u);
    expect(()=>edit(state,[photo,drawing('g1',['p1']),drawing('g2',['p2'],'e')])).toThrow(/guide drawing is the guide's original/u);
    const hidden=edit(state,[photo,{...drawing('g1',['p1']),visibility:'PRIVATE'}]);
    expect(hidden.record.media.find(m=>m.id==='g1')?.visibility).toBe('PRIVATE');
    // Other media stay editable as before.
    expect(edit(state,[drawing('g1',['p1'])]).record.media.map(m=>m.id)).toEqual(['g1']);
  });
  it('stays its source\'s under a person\'s media correction: a producer replacement shows, with the hiding kept',()=>{
    const state=newSourceRecord('rock',rock([photo,drawing('g1',['p1'])]));
    const corrected=edit(state,[{...photo,visibility:'MEMBERS'},{...drawing('g1',['p1']),visibility:'PRIVATE'}]);
    const replaced=contribute(corrected,rock([photo,drawing('g1',['p1','p2'],'f')],2));
    const shown=replaced.record.media.find(m=>m.id==='g1')!;
    expect(shown.problemIds).toEqual(['p1','p2']);expect(shown.sha256).toBe(sha('f'));expect(shown.visibility).toBe('PRIVATE');
    expect(replaced.record.media.find(m=>m.id==='photo')?.visibility).toBe('MEMBERS');
    // A drawing its source withdraws is gone even though the correction listed it.
    const withdrawn=contribute(replaced,rock([photo],3));
    expect(withdrawn.record.media.some(m=>m.kind==='GUIDE_DRAWING')).toBe(false);
  });
});

describe('delivering a guide drawing',()=>{
  const refusal=(raw:unknown)=>{try{validateCurrentClimbDelivery(raw);return undefined;}catch(error){return error instanceof ClimbRulesRefusal?error.reason:String(error);}};
  const withDrawing=(source?:{sourceId?:string;sourceDocumentId?:string})=>{
    const p=preparedDelivery(),r=p.records.find(x=>x.id==='rock')!;
    r.fields.media=[drawing('g1',['climb'],'d',source?.sourceId??p.sourceId,source?.sourceDocumentId??p.sourceDocumentId)];return p;
  };
  it('accepts the source\'s own page',()=>{expect(refusal(withDrawing())).toBeUndefined();});
  it('refuses a drawing bound to another source or an undelivered document version',()=>{
    expect(refusal(withDrawing({sourceId:randomUUID()}))).toBe('guide_drawing_source_binding');
    expect(refusal(withDrawing({sourceDocumentId:randomUUID()}))).toBe('guide_drawing_source_binding');
  });
});
