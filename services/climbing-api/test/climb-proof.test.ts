import {describe,it,expect,vi} from 'vitest';
import {HttpClimbProof} from '../src/climb-proof.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {completeDelivery,preparedDelivery} from '../../../test/fixtures/climb-delivery.js';
import {validateCurrentClimbDelivery,type PendingPhotoBindingSchema,type PendingAssessmentBindingSchema} from '../../../src/climbing/climb-delivery.js';
import type {z} from 'zod';
import {heldCatalogMedia,type HeldMedia,type HeldProviderMedia} from '../src/held-provider-media.js';

type PhotoBinding=z.infer<typeof PendingPhotoBindingSchema>;
type AssessmentBinding=z.infer<typeof PendingAssessmentBindingSchema>;
function fixture(held?:HeldProviderMedia,prepare?:(payload:ReturnType<typeof completeDelivery>)=>PhotoBinding|undefined|void,
  payload=completeDelivery(),prepareAssessment?:(payload:ReturnType<typeof completeDelivery>)=>AssessmentBinding){
  const pending=prepare?.(payload),assessment=prepareAssessment?.(payload);
  const approval=payload.approvals[0]!,media=payload.records.at(-1)!.fields.media[0]!;
  const seal={schemaVersion:1,contract:'rocksuite.climb-seal.v1',idempotencyKey:payload.idempotencyKey,payloadSha256:canonicalHash(payload),
    assemblyId:payload.assembly.id,dependencySha256:payload.assembly.dependencySha256,
    generatedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),
    ...(pending?{pendingPhotoBindings:[pending]}:{}),...(assessment?{pendingAssessmentBindings:[assessment]}:{})};
  const source={sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256};
  const asset={assetId:media.assetId,sha256:media.sha256,byteSize:media.byteSize,mimeType:media.mimeType};
  const pendingAsset=pending?{schemaVersion:1,contract:'rocksuite.photo-asset.receipt.v1',assetId:pending.catalogAssetId,
    sha256:pending.projectedPhotoSha256,byteSize:119,mimeType:'image/jpeg',width:320,height:800}:undefined;
  const responses={seal:{...seal,evidenceSha256:canonicalHash(seal)},source:{...source,receiptSha256:canonicalHash(source)},
    asset:{...asset,receiptSha256:canonicalHash(asset)},
    pending:pendingAsset?{...pendingAsset,receiptSha256:canonicalHash(pendingAsset)}:undefined};
  const approvals={verifyReference:vi.fn(async()=>({producer:'rockingest' as const,authorizationId:approval.authorizationId,actorId:approval.actorId,payloadSha256:approval.payloadSha256}))};
  const transport=vi.fn(async(url:URL|RequestInfo,init?:RequestInit)=>{
    expect(init?.redirect).toBe('error');expect(init?.headers).toMatchObject({authorization:expect.stringMatching(/^Bearer /u)});
    const address=String(url),value=address.includes('climb-seal')?responses.seal:address.includes('source-copies')?responses.source:
      address.endsWith('/climb-assets/receipts')?[responses.asset,...(responses.pending?[responses.pending]:[])]:
      address.includes(pending?.catalogAssetId??'missing-pending-asset')?responses.pending:responses.asset;
    return new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
  });
  const verifier=new HttpClimbProof({rockingest:{origin:'https://producer.test',token:'producer'},archive:{origin:'https://archive.test',token:'archive'},catalog:{origin:'https://catalog.test',token:'catalog'}},approvals,transport,held);
  return {payload,approval,responses,approvals,transport,verifier,media};
}
describe('assembled climb authorization and immutable media proof',()=>{
  it('checks the exact assembly, actual human approval, source original and photo receipt',async()=>{
    const f=fixture();await f.verifier.verify(f.payload);
    expect(f.approvals.verifyReference).toHaveBeenCalledWith('rockingest',{authorizationId:f.approval.authorizationId,
      payloadSha256:f.approval.payloadSha256,idempotencyKey:f.approval.requestId,approvingUserId:f.approval.actorId});
    expect(f.transport).toHaveBeenCalledTimes(3);
  });
  it.each(['expired','assembly','photo','source'] as const)('fails closed on %s evidence',async scenario=>{
    const f=fixture();
    if(scenario==='expired')f.responses.seal.expiresAt=new Date(Date.now()-1000).toISOString();
    if(scenario==='assembly')f.responses.seal.dependencySha256='b'.repeat(64);
    if(scenario==='photo')f.responses.asset.sha256='b'.repeat(64);
    if(scenario==='source')f.responses.source.sha256='b'.repeat(64);
    await expect(f.verifier.verify(f.payload)).rejects.toThrow();
  });
  it('cannot substitute service authority for a revoked human approval',async()=>{
    const f=fixture();f.approvals.verifyReference.mockRejectedValueOnce(Error('Revoked'));
    await expect(f.verifier.verify(f.payload)).rejects.toThrow('Revoked');
  });
  it('answers a seal timeout as unavailable evidence (503), not an owner failure',async()=>{
    const f=fixture();f.transport.mockRejectedValueOnce(new DOMException('The operation was aborted due to timeout','TimeoutError'));
    await expect(f.verifier.verify(f.payload)).rejects.toMatchObject({status:503,message:'Source evidence could not be verified'});
  });
});

describe('scoped source line photo proof alongside approved drawing',()=>{
  const asset={schemaVersion:1,contract:'rocksuite.photo-asset.receipt.v1',assetId:'ccca343b-902e-4e31-b476-99e99478ad08',
    sha256:'4'.repeat(64),byteSize:119,mimeType:'image/jpeg',width:320,height:800};
  const scoped=()=>fixture(undefined,payload=>{
    const root=payload.records.find(r=>r.id===payload.climbId)!;
    payload.assembly.rulesVersion=8;
    const source={sourceDocumentId:payload.sourceDocumentId,sourceSha256:payload.sourceSha256,
      originalPhotoSha256:'c'.repeat(64),projectedPhotoSha256:asset.sha256};
    root.fields.climb!.processing=[{key:'pending-different-view',element:'line',status:'PENDING',
      reason:'Unresolved fork on this photo',source:{...source,evidenceIds:root.evidenceIds}}];
    return {key:'pending-different-view',...source,catalogAssetId:asset.assetId,catalogReceiptSha256:canonicalHash(asset)};
  },preparedDelivery());
  const reseal=(f:ReturnType<typeof scoped>)=>{
    f.responses.seal.payloadSha256=canonicalHash(f.payload);
    const {evidenceSha256:_,...seal}=f.responses.seal;
    f.responses.seal.evidenceSha256=canonicalHash(seal);
  };
  it('reopens the exact registered original without requiring an unreviewed photo to be publicly attached',async()=>{
    const f=scoped();
    expect(()=>validateCurrentClimbDelivery(f.payload)).not.toThrow();
    expect(f.payload.records.find(r=>r.id===f.payload.climbId)!.fields.climb?.drawings).not.toHaveLength(0);
    expect(f.payload.records.some(r=>r.fields.media.some(m=>m.assetId===asset.assetId))).toBe(false);
    await expect(f.verifier.verify(f.payload)).resolves.toMatchObject({pendingPhotoBindings:[{catalogAssetId:asset.assetId}]});
    expect(f.transport.mock.calls.some(([url,init])=>String(url).endsWith('/climb-assets/receipts')&&
      JSON.parse(String(init?.body)).ids.includes(asset.assetId))).toBe(true);
  });
  it.each(['missing','crossed','unregistered','wrong-edition','duplicate','changed-receipt'] as const)(
    'refuses a correctly hashed envelope with %s scoped proof',async scenario=>{
      const f=scoped(),scope=f.payload.records.find(r=>r.id===f.payload.climbId)!.fields.climb!.processing![0]!.source!,
        binding=f.responses.seal.pendingPhotoBindings![0]!;
      if(scenario==='missing')delete f.responses.seal.pendingPhotoBindings;
      if(scenario==='crossed')scope.originalPhotoSha256='7'.repeat(64);
      if(scenario==='unregistered')scope.projectedPhotoSha256=binding.projectedPhotoSha256='6'.repeat(64);
      if(scenario==='wrong-edition')binding.sourceDocumentId='c1956d37-284d-4c0f-b4f3-914171d4a39c';
      if(scenario==='duplicate')f.responses.seal.pendingPhotoBindings!.push(binding);
      if(scenario==='changed-receipt')binding.catalogReceiptSha256='1'.repeat(64);
      reseal(f);
      await expect(f.verifier.verify(f.payload)).rejects.toMatchObject(scenario==='missing'?
        {reason:'pending_photo_bindings_unavailable'}:{reason:scenario==='unregistered'||scenario==='changed-receipt'?
          'climb_pending_line_catalog_receipt_mismatch':'climb_pending_line_photo_binding_mismatch'});
    });
});

// 2.8.8a (e7 2026-11-21): the catalog's own map, delivered exactly as the owner holds it on that record, needs no receipt.
describe('provider media the owner already holds',()=>{
  type Fixture=ReturnType<typeof fixture>;
  const climbRecord=(f:Fixture)=>f.payload.records.at(-1)!.id;
  const heldAs=(recordId:(f:Fixture)=>string,change:Partial<HeldMedia>={}):[HeldProviderMedia,{f?:Fixture}]=>{
    const box:{f?:Fixture}={};
    return [vi.fn(async()=>{const f=box.f!,m=f.media,item:HeldMedia={id:m.id,assetId:m.assetId,sha256:m.sha256,byteSize:m.byteSize,
      mimeType:m.mimeType,status:'READY',...change};return new Map([[recordId(f),[item]]]);}),box];
  };
  const catalogCalls=(f:Fixture)=>f.transport.mock.calls.filter(([url])=>String(url).includes('climb-assets')).length;
  it('passes the Altos Picos shape (the provider map on the same record) without a climb-asset receipt',async()=>{
    const [held,box]=heldAs(climbRecord);const f=fixture(held);box.f=f;
    await f.verifier.verify(f.payload);
    expect(held).toHaveBeenCalledWith(f.payload.records.flatMap(r=>r.fields.media.filter(m=>m.provider==='CATALOG').map(()=>r.id)));
    expect(catalogCalls(f)).toBe(0);expect(f.transport).toHaveBeenCalledTimes(2);
  });
  it.each([
    ['the same id held on a different record',()=>'another-record',{}],
    ['a different sha256',climbRecord,{sha256:'b'.repeat(64)}],
    ['a different byte size',climbRecord,{byteSize:101}],
    ['a provider item that is not READY',climbRecord,{status:'PENDING'}],
  ] as [string,(f:Fixture)=>string,Partial<HeldMedia>][])('still asks for the receipt with %s',async(_name,record,change)=>{
    const [held,box]=heldAs(record,change);const f=fixture(held);box.f=f;
    await f.verifier.verify(f.payload);
    expect(catalogCalls(f)).toBe(1);
    f.responses.asset.sha256='b'.repeat(64);
    await expect(f.verifier.verify(f.payload)).rejects.toMatchObject({status:503});
  });
  it('asks for the receipt when the item is not the provider object itself (its id differs from its asset id)',async()=>{
    const [held,box]=heldAs(climbRecord,{id:'photo-copy'});
    const f=fixture(held,payload=>{payload.records.at(-1)!.fields.media[0]!.id='photo-copy';});box.f=f;
    await f.verifier.verify(f.payload);
    expect(catalogCalls(f)).toBe(1);
  });
  it('falls back to receipts when the owner cannot read what it holds',async()=>{
    const f=fixture(vi.fn(async()=>{throw Error('database unavailable');}));
    await f.verifier.verify(f.payload);
    expect(catalogCalls(f)).toBe(1);
  });
  it('reads only CATALOG items that their own snapshot manages',()=>{
    const item={id:'a',assetId:'a',sha256:'c'.repeat(64),byteSize:1,mimeType:'image/jpeg',status:'READY',kind:'SOURCE_MAP'};
    expect(heldCatalogMedia([{provider:'CATALOG',assetIds:['a'],media:[item,{...item,id:'b',assetId:'b'}]},
      {provider:'ROCKDEV',assetIds:['c'],media:[{...item,id:'c',assetId:'c'}]},null,'x'])).toEqual([
      {id:'a',assetId:'a',sha256:'c'.repeat(64),byteSize:1,mimeType:'image/jpeg',status:'READY'}]);
    expect(heldCatalogMedia(undefined)).toEqual([]);
  });
});

describe('scoped unresolved source assessment seal',()=>{
  const scoped=()=>fixture(undefined,undefined,preparedDelivery(),payload=>{
    const root=payload.records.at(-1)!,sector=payload.records.find(r=>r.id==='sector')!;
    payload.assembly.rulesVersion=9;
    const originals=[{id:'1'.repeat(64),sha256:'2'.repeat(64),kind:'website-assessment-page' as const,role:'publisherPage'},
      {id:'3'.repeat(64),sha256:'4'.repeat(64),kind:'website-assessment-image' as const,role:'publisherImage'}];
    const source={sourceDocumentId:payload.sourceDocumentId,sourceSha256:payload.sourceSha256,scopeSha256:'8'.repeat(64),
      questionKey:'9'.repeat(64),originalsSha256:canonicalHash(originals),evidenceIds:sector.evidenceIds,sectorId:sector.id};
    root.evidenceIds.push(...source.evidenceIds);
    root.fields.climb!.processing=[{key:'map-pending',element:'container_maps',status:'PENDING',reason:'Source map inspection open',sourceAssessment:source}];
    sector.fields.container!.guideMaps={status:'PENDING',reason:'Source map inspection open',source};
    return {key:'map-pending',element:'container_maps',source:{...source},originals};
  });
  it('requires intact source roster and historical source receipt beside ordinary media',async()=>{
    const f=scoped();expect(()=>validateCurrentClimbDelivery(f.payload)).not.toThrow();
    await expect(f.verifier.verify(f.payload)).resolves.toMatchObject({pendingAssessmentBindings:[{key:'map-pending'}]});
  });
  it.each(['missing','crossed question','changed image','repeated original'] as const)('refuses %s independently of a newly calculated envelope hash',async name=>{
    const f=scoped(),binding=f.responses.seal.pendingAssessmentBindings![0]!;
    if(name==='missing')delete f.responses.seal.pendingAssessmentBindings;
    if(name==='crossed question')binding.source.questionKey='0'.repeat(64);
    if(name==='changed image')binding.originals[1]!.sha256='0'.repeat(64);
    if(name==='repeated original')binding.originals.push(binding.originals[0]!);
    const {evidenceSha256:_,...seal}=f.responses.seal;f.responses.seal.evidenceSha256=canonicalHash(seal);
    await expect(f.verifier.verify(f.payload)).rejects.toMatchObject({reason:name==='missing'?'pending_assessment_bindings_unavailable':'climb_pending_assessment_binding_mismatch'});
  });
});
