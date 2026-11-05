import {randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {HttpSourceProof} from '../src/source-proof.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {sourcePayload} from './source-fixtures.js';

const config={rockingest:{origin:'https://ingest.test',token:'i'.repeat(43)},rockdev:{origin:'https://editor.test',token:'d'.repeat(43)},archive:{origin:'https://archive.test',token:'a'.repeat(43)}};
const json=(value:unknown)=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
function fixture(rockdev=false){
  const payload=sourcePayload(rockdev),authorizationId=randomUUID(),now=Date.now();
  const seal:any={schemaVersion:rockdev?1:2,contract:rockdev?'rockdev.review-seal.v1':'rockingest.approval-seal.v2',
    authorizationId,payloadSha256:canonicalHash(payload),idempotencyKey:payload.idempotencyKey,
    sourceDocumentId:payload.sourceDocumentId,sourceSha256:payload.sourceSha256,approvingUserId:payload.submittedByUserId,
    factCount:payload.facts.length,generatedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString(),
    ...(rockdev?{sourceId:payload.sourceId}:{sources:[{sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256}]})};
  const copy:any={contract:'topomare.rockdb.source-copy.v1',sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256,
    objectKey:'source-copies/objects/'+payload.sourceSha256,sizeBytes:123,verifiedAt:new Date(now).toISOString()};
  const fetcher=vi.fn(async(url:unknown,init:RequestInit)=>{
    expect(init.redirect).toBe('error');expect(init.signal).toBeDefined();
    if(String(url).startsWith(config.archive.origin))return json({...copy,receiptSha256:canonicalHash(copy)});
    expect(JSON.parse(init.body as string)).toMatchObject({authorizationId,payloadSha256:canonicalHash(payload),idempotencyKey:payload.idempotencyKey});
    return json({...seal,evidenceSha256:canonicalHash(seal)});
  }) as unknown as typeof fetch;
  return {payload,authorizationId,seal,copy,fetcher,provider:new HttpSourceProof(config,fetcher)};
}
describe('producer evidence verification',()=>{
  it.each([false,true])('checks retained %s producer evidence through its own HTTP boundary',async rockdev=>{
    const f=fixture(rockdev);expect(await f.provider.verify(f.authorizationId,f.payload)).toMatchObject({sources:[{sha256:f.payload.sourceSha256}]});
    const urls=vi.mocked(f.fetcher).mock.calls.map(call=>String(call[0]));
    expect(urls[0]).toBe(rockdev?'https://editor.test/internal/v1/reviewed-facts/seal':'https://ingest.test/internal/v2/approval-seal');
    expect(urls.filter(url=>url.startsWith('https://archive.test'))).toHaveLength(rockdev?0:1);
  });
  it('rejects stale, wrongly bound and incompletely retained evidence even with a correct response hash',async()=>{
    for(const mutate of [(f:ReturnType<typeof fixture>)=>{f.seal.approvingUserId=randomUUID();},
      (f:ReturnType<typeof fixture>)=>{f.seal.expiresAt=new Date(Date.now()-1).toISOString();},
      (f:ReturnType<typeof fixture>)=>{f.seal.sources=[];},
      (f:ReturnType<typeof fixture>)=>{f.copy.objectKey='some-other-storage/object';}]){
      const f=fixture();mutate(f);await expect(f.provider.verify(f.authorizationId,f.payload)).rejects.toMatchObject({status:503});
    }
  });
  it('requires the exact reviewed development snapshot and does not treat protected media as published bytes',async()=>{
    const f=fixture(true);f.payload.facts[0]!.sourceVersionId=randomUUID();f.seal.payloadSha256=canonicalHash(f.payload);
    await expect(f.provider.verify(f.authorizationId,f.payload)).rejects.toMatchObject({status:400});
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it('bounds response streams and rejects a changed seal checksum',async()=>{
    const f=fixture();
    for(const response of [()=>new Response(' '.repeat(128*1024+1),{headers:{'content-type':'application/json'}}),
      ()=>json({...f.seal,evidenceSha256:'0'.repeat(64)}),()=>new Response('',{status:403})]){
      await expect(new HttpSourceProof(config,async()=>response()).verify(f.authorizationId,f.payload)).rejects.toMatchObject({status:503});
    }
  });
});
