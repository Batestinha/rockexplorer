import {randomUUID} from 'node:crypto';
import {describe,expect,it,vi} from 'vitest';
import {ClimbingRecordSchema} from '../../../src/climbing/model.js';
import {missingClimbElements,validateCurrentClimbDelivery} from '../../../src/climbing/climb-delivery.js';
import {editRecord,newSourceRecord} from '../../../src/climbing/record-state.js';
import {mediaViews} from '../../../src/climbing/media-views.js';
import {mediaForRecord} from '../../../src/climbing/published-media.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {documentaryPhotosEnabled} from '../src/documentary-photos.js';

const sample=()=>{
  const delivery=preparedDelivery(),record=delivery.records.find(r=>r.id===delivery.climbId)!;
  const evidenceId=randomUUID();
  record.evidenceIds.push(evidenceId);
  const photo={
    id:'action',assetId:'action',kind:'PHOTO' as const,provider:'CATALOG' as const,status:'READY' as const,
    sha256:'b'.repeat(64),byteSize:125,mimeType:'image/jpeg',revision:1,problemIds:[],
    attribution:'Sal Lima climbing Archway. Photo by Mara Costa.',
    documentaryPhoto:{sourceId:delivery.sourceId,sourceDocumentId:delivery.sourceDocumentId,
      sourceSubjectId:record.fields.sources[0]!.subjectId,evidenceId,evidenceSha256:'c'.repeat(64),originalSha256:'d'.repeat(64)},
  };
  record.fields.media.push(photo);
  return {delivery,record,photo};
};

function receiver(enabled:boolean){
  let stored:{receipt:unknown;payload_sha256:string}|undefined;
  const client={release:vi.fn(),query:vi.fn(async(sql:string,params:unknown[]=[]):Promise<{rows:unknown[]}>=>{
    if(sql.includes('max(sequence)'))return {rows:[{value:'1'}]};
    if(sql.includes('INSERT INTO climbing.climb_deliveries')){
      stored={receipt:JSON.parse(String(params[9])),payload_sha256:String(params[6])};
    }
    return {rows:[]};
  })};
  const pool={query:vi.fn(async()=>({rows:stored?[stored]:[]})),connect:vi.fn(async()=>client)};
  const proof={verify:vi.fn(async()=>({verified:true}))};
  const states=new Map<string,ReturnType<typeof newSourceRecord>>();
  const acceptClimb=vi.fn(async(_client:unknown,payload:ReturnType<typeof sample>['delivery'])=>{
    for(const input of payload.records){
      states.set(input.id,newSourceRecord(input.id,{key:'rocksuite:'+payload.sourceId+':'+input.id,
        revision:input.revision,withdrawn:false,fields:input.fields,claimIds:input.evidenceIds}));
    }
    return true;
  });
  const ledger=new ClimbLedger(pool as never,{acceptClimb},proof,{verify:async()=>[],markReferenced:async()=>{}},
    {documentaryPhotos:enabled});
  return {ledger,proof,pool,acceptClimb,states};
}

describe('captioned documentary photographs at the shared receiver',()=>{
  it('retains the cited photo in the current record and projects it as ready, without changing topo media',async()=>{
    const {delivery,record,photo}=sample();
    const {ledger,pool,proof,states,acceptClimb}=receiver(true);
    expect(ledger.documentaryCapability()).toEqual({contract:'rocksuite.climb-delivery-documentary-capability.v1',documentaryPhotos:true});
    validateCurrentClimbDelivery(delivery);
    const receipt=await ledger.receive(delivery);
    expect(receipt.payloadSha256).toBe(canonicalHash(delivery));
    await expect(ledger.receive(delivery)).resolves.toEqual(receipt);
    const changed=structuredClone(delivery);
    changed.records.find(r=>r.id===record.id)!.fields.media[1]!.attribution='Changed caption';
    await expect(ledger.receive(changed)).rejects.toThrow('climb_idempotency_conflict');
    expect(proof.verify).toHaveBeenCalledTimes(1);
    expect(pool.connect).toHaveBeenCalledTimes(1);
    expect(acceptClimb).toHaveBeenCalledTimes(1);
    const state=states.get(record.id)!;
    const owner=state.record;
    expect(ClimbingRecordSchema.parse(owner).media.find(m=>m.id===photo.id)).toEqual(photo);
    expect(owner.climb?.drawings).toEqual(record.fields.climb?.drawings);
    const projected=mediaForRecord(owner,new Map([...states].map(([key,state])=>[key,state.record])));
    expect(mediaViews(projected).find(view=>view.original?.id===photo.id)).toMatchObject({original:photo,pending:false});
    expect(()=>editRecord(state,{mutationId:randomUUID(),expectedRevision:owner.revision,patch:{media:owner.media.map(m=>m.id===photo.id?
      {...m,attribution:'Manually relabelled'}:m)},reset:[]})).toThrow('Only a source contribution');
  });

  it('needs reader readiness, a separate topographic photograph and no editor authority to invent an attribution',async()=>{
    const {delivery,record,photo}=sample();
    const {ledger,proof}=receiver(false);
    expect(ledger.documentaryCapability()).toEqual({contract:'rocksuite.climb-delivery-documentary-capability.v1',documentaryPhotos:false});
    await expect(ledger.receive(delivery)).rejects.toThrow('documentary_photos_disabled');
    expect(proof.verify).not.toHaveBeenCalled();
    expect(documentaryPhotosEnabled({})).toBe(false);
    expect(documentaryPhotosEnabled({CLIMBING_DOCUMENTARY_PHOTOS:'on:readers-checked:test'})).toBe(true);
    expect(()=>documentaryPhotosEnabled({CLIMBING_DOCUMENTARY_PHOTOS:'on'})).toThrow('readers-checked');
    expect(missingClimbElements({...record.fields,id:record.id,revision:1,media:[photo],
      climb:{...record.fields.climb!,drawings:[]}})).toEqual(['photograph','line']);
  });

  it.each(['unlabelled photo','wrong evidence','wrong source document','wrong subject','drawn id','drawn hash alias',
    'topo metadata','topo original alias','other record','non-Catalog','unready','missing caption','same hash alias'])(
    'rejects %s before verifying proof or opening a write transaction',async mode=>{
      const {delivery,record,photo}=sample();
      const others=record.fields.media[0]!;
      if(mode==='unlabelled photo')delete record.fields.media[1]!.documentaryPhoto;
      if(mode==='wrong evidence')photo.documentaryPhoto.evidenceId=delivery.records[0]!.evidenceIds[0]!;
      if(mode==='wrong source document')photo.documentaryPhoto.sourceDocumentId=randomUUID();
      if(mode==='wrong subject')photo.documentaryPhoto.sourceSubjectId=randomUUID();
      if(mode==='drawn id')record.fields.climb!.drawings.push({photoId:photo.id,photoSha256:photo.sha256,points:[{x:.2,y:.8},{x:.8,y:.3}]});
      if(mode==='drawn hash alias')Object.assign(photo.documentaryPhoto,{originalSha256:others.sha256});
      if(mode==='topo metadata')Object.assign(photo,{preparation:others.preparation});
      if(mode==='topo original alias')Object.assign(others,{imageView:{id:'base',role:'ORIGINAL',originalSha256:photo.sha256,processing:'PENDING'}});
      if(mode==='other record')delivery.records[0]!.fields.media.push(record.fields.media.pop()!);
      if(mode==='non-Catalog')record.fields.media[1]!.provider='ROCKDEV';
      if(mode==='unready')record.fields.media[1]!.status='PENDING';
      if(mode==='missing caption')photo.attribution=' ';
      if(mode==='same hash alias')photo.sha256=others.sha256!;
      const {ledger,proof,pool}=receiver(true);
      await expect(ledger.receive(delivery)).rejects.toThrow(mode==='unlabelled photo'?'topo_preparation_required':undefined);
      expect(proof.verify).not.toHaveBeenCalled();
      expect(pool.connect).not.toHaveBeenCalled();
    });
});
