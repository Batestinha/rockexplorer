import {describe,it,expect,vi} from 'vitest';
import {HttpClimbProof} from '../src/climb-proof.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {completeDelivery} from '../../../test/fixtures/climb-delivery.js';

function fixture(){
  const payload=completeDelivery(),approval=payload.approvals[0]!,media=payload.records.at(-1)!.fields.media[0]!;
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
  const verifier=new HttpClimbProof({rockingest:{origin:'https://producer.test',token:'producer'},archive:{origin:'https://archive.test',token:'archive'},catalog:{origin:'https://catalog.test',token:'catalog'}},approvals,transport);
  return {payload,approval,responses,approvals,transport,verifier};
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
