import {z} from 'zod';
import {CLIMBING_AUTHORIZATION_PATH} from '@topomare/climbing-authorization';
import {ApprovedDeliveryAuthorizationSchema} from '../../../dist/climbing/approved-facts.js';
import {ApprovedFactsEnvelopeV2Schema,RockdevReviewedFactsV1Schema,RockdevDeliveryAuthorizationV1Schema,
  type ReviewedFactsEnvelope} from '../../../dist/climbing/spatial-observations.js';
import {canonicalHash} from './canonical-hash.js';

export class SourceAuthorizationFailure extends Error{
  constructor(readonly status:400|403|503){super('Source approval unavailable or denied');}
}
export type SourceApproval={producer:'rockingest'|'rockdev';authorizationId:string;actorId:string;payloadSha256:string};

/** Recheck Platform's retained, exact-payload human approval on every attempt.
 * A producer key authenticates transport; it cannot assert an approving person.
 * The destination's legacy wire name remains valid during owner migration. */
export class PlatformSourceApproval{
  private readonly origin:string;
  constructor(origin:string,private readonly token:string,private readonly transport:typeof fetch=fetch){
    const url=new URL(origin);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||
      !/^[A-Za-z0-9_-]{43}$/u.test(token))throw Error('Invalid source authorization configuration');
    this.origin=url.origin;
  }
  async verify(authorizationId:string,raw:ReviewedFactsEnvelope):Promise<SourceApproval>{
    z.string().uuid().parse(authorizationId);
    const payload=raw.sourceSystem==='ROCKDEV'?RockdevReviewedFactsV1Schema.parse(raw):ApprovedFactsEnvelopeV2Schema.parse(raw);
    // System derivation has its own lineage-based boundary. It must never be
    // recorded as a human approving a fact they did not review.
    if(payload.facts.some(fact=>fact.approval.kind==='system_derivation'))throw new SourceAuthorizationFailure(400);
    return this.verifyReference(payload.sourceSystem==='ROCKDEV'?'rockdev':'rockingest',{
      authorizationId,payloadSha256:canonicalHash(payload),idempotencyKey:payload.idempotencyKey,approvingUserId:payload.submittedByUserId});
  }
  /** An assembly cites exact retained approvals without forwarding their Raw Facts. */
  async verifyReference(producer:'rockdev'|'rockingest',input:{authorizationId:string;payloadSha256:string;idempotencyKey:string;approvingUserId:string}):Promise<SourceApproval>{
    const {authorizationId,payloadSha256}=input;
    z.object({authorizationId:z.string().uuid(),payloadSha256:z.string().regex(/^[a-f0-9]{64}$/u),idempotencyKey:z.string().uuid(),approvingUserId:z.string().uuid()}).strict().parse(input);
    const signal=AbortSignal.timeout(5000);
    try{
      const response=await this.transport(this.origin+CLIMBING_AUTHORIZATION_PATH+'/deliveries/'+producer,{
        method:'POST',redirect:'error',signal,headers:{authorization:'Bearer '+this.token,'content-type':'application/json','cache-control':'no-store'},
        body:JSON.stringify({schemaVersion:1,contract:'platform.approved-delivery.verify.v1',authorizationId,payloadSha256,
          idempotencyKey:input.idempotencyKey,approvingUserId:input.approvingUserId,destination:'rockdb'})});
      if(!response.ok){await response.body?.cancel();throw new SourceAuthorizationFailure(response.status===403?403:503);}
      if(response.headers.get('content-type')?.split(';')[0]!=='application/json'){
        await response.body?.cancel();throw new SourceAuthorizationFailure(503);
      }
      const reader=response.body?.getReader();if(!reader)throw new SourceAuthorizationFailure(503);
      const chunks:Uint8Array[]=[];let length=0;
      try{while(true){const chunk=await reader.read();signal.throwIfAborted();if(chunk.done)break;
        length+=chunk.value.byteLength;if(length>8192)throw new SourceAuthorizationFailure(503);chunks.push(chunk.value);}}
      finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
      const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const claim=producer==='rockdev'?RockdevDeliveryAuthorizationV1Schema.parse(value):ApprovedDeliveryAuthorizationSchema.parse(value);
      if(claim.id!==authorizationId||claim.approvingUserId!==input.approvingUserId||
        claim.payloadSha256!==payloadSha256||claim.idempotencyKey!==input.idempotencyKey)
        throw new SourceAuthorizationFailure(503);
      return {producer,authorizationId,actorId:claim.approvingUserId,payloadSha256};
    }catch(error){if(error instanceof SourceAuthorizationFailure)throw error;throw new SourceAuthorizationFailure(503);}
  }
}
