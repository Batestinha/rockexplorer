import {describe,it,expect,vi} from 'vitest';
import {HttpClimbProof} from '../src/climb-proof.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {completeDelivery} from '../../../test/fixtures/climb-delivery.js';
import {heldCatalogMedia,type HeldMedia,type HeldProviderMedia} from '../src/held-provider-media.js';

function fixture(held?:HeldProviderMedia,prepare?:(payload:ReturnType<typeof completeDelivery>)=>void){
  const payload=completeDelivery();prepare?.(payload);
  const approval=payload.approvals[0]!,media=payload.records.at(-1)!.fields.media[0]!;
  const seal={schemaVersion:1,contract:'rocksuite.climb-seal.v1',idempotencyKey:payload.idempotencyKey,payloadSha256:canonicalHash(payload),
    assemblyId:payload.assembly.id,dependencySha256:payload.assembly.dependencySha256,
    generatedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()};
  const source={sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256};
  const asset={assetId:media.assetId,sha256:media.sha256,byteSize:media.byteSize,mimeType:media.mimeType};
  const responses={seal:{...seal,evidenceSha256:canonicalHash(seal)},source:{...source,receiptSha256:canonicalHash(source)},asset:{...asset,receiptSha256:canonicalHash(asset)}};
  const approvals={verifyReference:vi.fn(async()=>({producer:'rockingest' as const,authorizationId:approval.authorizationId,actorId:approval.actorId,payloadSha256:approval.payloadSha256}))};
  const transport=vi.fn(async(url:URL|RequestInfo,init?:RequestInit)=>{
    expect(init?.redirect).toBe('error');expect(init?.headers).toMatchObject({authorization:expect.stringMatching(/^Bearer /u)});
    const address=String(url),value=address.includes('climb-seal')?responses.seal:address.includes('source-copies')?responses.source:responses.asset;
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
