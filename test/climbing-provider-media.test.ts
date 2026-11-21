import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {MediaSnapshotContentSchema,type MediaSnapshotContent} from '../src/climbing/media.js';
import {newHumanRecord,resolveRecordState,editRecord,orderPhotos,mergeRecordStates,replaceRecordReferences,type RecordState} from '../src/climbing/record-state.js';

const photo=(id:string,revision=1):MediaSnapshotContent['media'][number]=>({id,assetId:id,provider:'ROCKDEV',kind:'PHOTO',revision,
  versionId:null,status:'READY',sha256:'a'.repeat(64),byteSize:123,mimeType:'image/jpeg',problemIds:[]});
const record=(id='boulder'):ClimbingRecord=>ClimbingRecordSchema.parse({id,revision:0,kind:'BOULDER',name:'Human name',description:'',parentId:'sector',
  visibility:'PUBLIC',stage:'SCOUTED',generated:false,spatial:{point:{type:'Point',coordinates:[-8,40]},footprint:null,
    precision:'APPROXIMATE',horizontalUncertaintyMetres:250,evidenceIds:[]},sources:[],characteristics:[],media:[],establishment:[],grade:null,
  sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
const snapshot=(placeId='native-boulder',revision='1',media=[photo('photo')]):MediaSnapshotContent=>({provider:'ROCKDEV',placeId,revision,assetIds:['photo'],media});
function apply(state:RecordState,content:MediaSnapshotContent):RecordState{
  const next={...state,providerMedia:[...(state.providerMedia??[]).filter(s=>s.placeId!==content.placeId||s.provider!==content.provider),content]};
  return {...next,record:resolveRecordState(next)};
}
describe('provider media is evidence under owner publication rules',()=>{
  it('retains one exact photo order through provider updates and rejects stale or missing photos',()=>{
    const a=photo('first'),b=photo('second'),content={...snapshot(),assetIds:[a.id,b.id],media:[a,b]};
    const before=apply(newHumanRecord(record()),content),command={operation:'PHOTO_ORDER' as const,id:before.record.id,
      expectedRevision:before.record.revision,provider:'ROCKDEV' as const,photoIds:[b.id,a.id]};
    const ordered=orderPhotos(before,command);
    expect(ordered.record.presentation?.mediaOrder).toEqual([b.id,a.id]);
    expect(()=>orderPhotos(ordered,command)).toThrow(/changed/u);
    expect(()=>orderPhotos(before,{...command,photoIds:[a.id]})).toThrow(/differ/u);
    expect(()=>orderPhotos(before,{...command,photoIds:[a.id,a.id]})).toThrow();
    const refreshed=apply(ordered,{...content,revision:'2',media:[photo(a.id,2),b]});
    expect(refreshed.record.presentation?.mediaOrder).toEqual([b.id,a.id]);
    expect(refreshed.record.media.find(m=>m.id===a.id)?.revision).toBe(2);
  });
  it('updates immutable media while preserving human climbing values and visibility',()=>{
    const before=newHumanRecord(record()),after=apply(before,snapshot());
    expect(after.record).toMatchObject({...before.record,revision:2,media:[photo('photo')]});
    expect(after.corrections).toEqual(before.corrections);
    expect(()=>MediaSnapshotContentSchema.parse({...snapshot(),media:[{...photo('photo'),visibility:'PUBLIC'}]})).toThrow();
  });
  it('preserves explicit media visibility and hiding through provider revisions, and withdraws unavailable bytes',()=>{
    let state=apply(newHumanRecord(record()),snapshot());
    state=editRecord(state,{mutationId:randomUUID(),expectedRevision:2,patch:{media:[{...photo('photo'),visibility:'PRIVATE'}]},reset:[]});
    state=apply(state,snapshot('native-boulder','2',[photo('photo',2)]));
    expect(state.record.media[0]).toMatchObject({revision:2,visibility:'PRIVATE'});
    state=editRecord(state,{mutationId:randomUUID(),expectedRevision:4,patch:{media:[]},reset:[]});
    state=apply(state,snapshot('native-boulder','3',[photo('photo',3)]));expect(state.record.media).toEqual([]);
    state=editRecord(state,{mutationId:randomUUID(),expectedRevision:6,patch:{media:[{...photo('photo',3),visibility:'MEMBERS'}]},reset:[]});
    expect(state.record.media).toHaveLength(1);
    state=apply(state,snapshot('native-boulder','4',[]));expect(state.record.media).toEqual([]);
  });
  it('retains distinct native media associations through climbing merges and resolves problem aliases',()=>{
    const one=apply(newHumanRecord(record('one')),snapshot('native-one'));
    const other={...snapshot('native-two'),assetIds:['second'],media:[{...photo('second'),kind:'TOPO' as const,problemIds:['old-problem']}]};
    const two=apply(newHumanRecord(record('two')),other);
    const merged=mergeRecordStates(one,two,{mutationId:randomUUID(),targetId:'one',sourceId:'two',expectedTargetRevision:2,expectedSourceRevision:2,choices:{}});
    expect(merged.record.media.map(m=>m.id).sort()).toEqual(['photo','second']);
    expect(merged.providerMedia?.map(m=>m.placeId).sort()).toEqual(['native-one','native-two']);
    const renamed=replaceRecordReferences(merged,'old-problem','new-problem');
    expect(renamed.providerMedia?.find(m=>m.placeId==='native-two')?.media[0]?.problemIds).toEqual(['new-problem']);
    expect(apply(renamed,snapshot('native-one','2',[])).record.media.map(m=>m.id)).toEqual(['second']);
  });
});
// 2.8.9 (e7 2026-11-21): a guide-map page the catalog provides is shown once, as the provider's (Altos Picos abc1837b).
describe('a guide-map page the catalog provides is shown once',()=>{
  const source=(page:number,mapId='map-1')=>({sourceId:'11111111-1111-4111-8111-111111111111',sourceDocumentId:'22222222-2222-4222-8222-222222222222',
    mapId,page,role:'PAGE' as const,crop:null,order:page});
  const copy=(id:string,page:number,mapId='map-1')=>({id,kind:'SOURCE_MAP' as const,assetId:id,revision:1,problemIds:[],provider:'CATALOG' as const,
    status:'READY' as const,sha256:'a'.repeat(64),byteSize:10,mimeType:'image/jpeg',attribution:'Guide p. '+page+' (original guide map)',source:source(page,mapId)});
  const provided=(id:string,page:number):MediaSnapshotContent['media'][number]=>({...copy(id,page),versionId:null});
  const sector=(media:ReturnType<typeof copy>[])=>ClimbingRecordSchema.parse({id:'guide-sector',revision:1,kind:'SECTOR',name:'Sector',description:'',
    parentId:'area',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],
    media,establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
  const catalog=(media:MediaSnapshotContent['media']):MediaSnapshotContent=>({provider:'CATALOG',placeId:'catalog-sector',revision:'1',assetIds:media.map(m=>m.id),media});
  it('keeps the provider page and drops a contributed copy of the same map, page and role',()=>{
    const state=apply(newHumanRecord(sector([copy('copy-5',5)])),catalog([provided('provider-5',5)]));
    expect(state.record.media.map(m=>m.id)).toEqual(['provider-5']);
  });
  it('keeps a contributed page the provider does not hold (another map, as Tapada\'s own page 6)',()=>{
    const state=apply(newHumanRecord(sector([copy('own-6',6,'map-2')])),catalog([provided('provider-5',5)]));
    expect(state.record.media.map(m=>m.id).sort()).toEqual(['own-6','provider-5']);
  });
  it('does not let a copy stand in for a provider page a person suppressed',()=>{
    const held=apply(newHumanRecord(sector([copy('copy-5',5)])),catalog([provided('provider-5',5)]));
    const suppressed={...held,suppressedMediaIds:['provider-5']};
    expect(resolveRecordState(suppressed).media.map(m=>m.id)).toEqual([]);
  });
});
