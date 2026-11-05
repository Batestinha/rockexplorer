import {randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {PlatformSourceApproval} from '../src/source-authorization.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {ApprovedFactsEnvelopeV2Schema,RockdevReviewedFactsV1Schema,reviewedFactHashInput,
  type ReviewedFactRevisionV1,type ReviewedFactsEnvelope} from '../../../src/climbing/spatial-observations.js';

function payload(rockdev=false):ReviewedFactsEnvelope{
  const user=randomUUID(),document=randomUUID(),hash='a'.repeat(64);
  const fact:ReviewedFactRevisionV1={sourceSubjectId:'boulder',subjectKind:'boulder',observationId:'printed-name',revisionId:randomUUID(),
    revision:1,previousRevisionId:null,sourceVersionId:document,operation:'upsert',field:'name',value:'Named boulder',retractionReason:null,
    visibility:'MEMBERS',uncertain:false,verificationNote:null,derivation:{origin:'SOURCE',recipe:'printed',inputs:[],scannerDerived:false},
    factSha256:hash,citation:{sourceDocumentId:document,pageId:randomUUID(),pageNumber:1,sourceText:'Named boulder',imageUrl:null,locator:{},evidenceSha256:hash},
    approval:{id:randomUUID(),actorUserId:user,documentId:document,factSha256:hash,evidenceSha256:hash,kind:rockdev?'field_review':'fact_decision'}};
  fact.factSha256=canonicalHash(reviewedFactHashInput(fact));fact.approval.factSha256=fact.factSha256;
  const fields={sourceId:randomUUID(),sourceDocumentId:document,ingestionRunId:randomUUID(),sourceSha256:hash,idempotencyKey:randomUUID(),submittedByUserId:user,facts:[fact]};
  return rockdev?RockdevReviewedFactsV1Schema.parse({schemaVersion:1,contract:'rockdev.reviewed-facts.v1',sourceSystem:'ROCKDEV',...fields}):
    ApprovedFactsEnvelopeV2Schema.parse({schemaVersion:2,contract:'rockingest.approved-facts.v2',sourceSystem:'CLIMBING_INGEST',...fields});
}
const token=Buffer.alloc(32,1).toString('base64url');
const response=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
describe('source approval ownership boundary',()=>{
  it.each([false,true])('uses the original %s producer approval and rechecks every delivery attempt',async rockdev=>{
    const value=payload(rockdev),authorizationId=randomUUID();
    const fetcher=vi.fn(async(url:unknown,init:RequestInit)=>{
      expect(String(url).endsWith('/deliveries/'+(rockdev?'rockdev':'rockingest'))).toBe(true);expect(init.redirect).toBe('error');
      expect(JSON.parse(init.body as string)).toMatchObject({authorizationId,approvingUserId:value.submittedByUserId,payloadSha256:canonicalHash(value)});
      return response({schemaVersion:1,contract:rockdev?'platform.reviewed-delivery.v1':'platform.approved-delivery.v1',
        id:authorizationId,applicationKey:rockdev?'rockdev':'climbing-ingest',destination:'rockdb',approvingUserId:value.submittedByUserId,
        payloadSha256:canonicalHash(value),idempotencyKey:value.idempotencyKey});
    }) as unknown as typeof fetch;
    const verifier=new PlatformSourceApproval('https://platform.test',token,fetcher);
    for(let attempt=0;attempt<2;attempt++)expect(await verifier.verify(authorizationId,value)).toMatchObject({actorId:value.submittedByUserId});
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('rejects a revoked approval, mismatched actor, oversized response and system derivation',async()=>{
    const value=payload(),id=randomUUID();
    const wrong={schemaVersion:1,contract:'platform.approved-delivery.v1',applicationKey:'climbing-ingest',destination:'rockdb',id,
      approvingUserId:randomUUID(),payloadSha256:canonicalHash(value),idempotencyKey:value.idempotencyKey};
    for(const [reply,status] of [[()=>response({},403),403],[()=>response(wrong),503],
      [()=>new Response(' '.repeat(8193),{headers:{'content-type':'application/json'}}),503]] as const){
      await expect(new PlatformSourceApproval('https://platform.test',token,async()=>reply()).verify(id,value)).rejects.toMatchObject({status});
    }
    value.facts[0]!.approval.kind='system_derivation';const transport=vi.fn();
    await expect(new PlatformSourceApproval('https://platform.test',token,transport).verify(id,value)).rejects.toMatchObject({status:400});
    expect(transport).not.toHaveBeenCalled();
  });
});
