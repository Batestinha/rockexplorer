import {RockSuiteFacilitySealSchema,type RockSuiteFacilityContribution} from '../../../dist/climbing/facility-contribution.js';
import {boundedJson,SourceProofFailure} from './source-proof.js';
import {canonicalHash} from './canonical-hash.js';
import type {PlatformSourceApproval} from './source-authorization.js';
import type {z} from 'zod';

export type FacilitySeal=z.infer<typeof RockSuiteFacilitySealSchema>;
export interface FacilityProof{verify(payload:RockSuiteFacilityContribution,payloadSha256:string):Promise<FacilitySeal>}
type Endpoint={origin:string;token:string};
/** The producer seals the exact payload the owner received (on its climb seal endpoint, with the facility request
 * contract), every source version is a retained archive copy, and HUMAN approvals are confirmed with Platform. A seal or
 * receipt that cannot be checked in time is retryable (503), never an owner failure. */
export class HttpFacilityProof implements FacilityProof{
  constructor(private readonly providers:{rockingest:Endpoint;archive:Endpoint},private readonly approvals:Pick<PlatformSourceApproval,'verifyReference'>,
    private readonly transport:typeof fetch=fetch){}
  private async request(provider:Endpoint,path:string,body?:unknown){
    const signal=AbortSignal.timeout(10000);
    try{
      return await boundedJson(await this.transport(new URL(path,provider.origin),{method:body===undefined?'GET':'POST',redirect:'error',signal,
        headers:{authorization:'Bearer '+provider.token,'content-type':'application/json','cache-control':'no-store'},
        ...(body===undefined?{}:{body:JSON.stringify(body)})}),256*1024,signal);
    }catch(error){
      if(error instanceof SourceProofFailure)throw error;
      // A timeout, refused connection or malformed answer is unavailable evidence, retried by the producer.
      throw new SourceProofFailure();
    }
  }
  async verify(payload:RockSuiteFacilityContribution,payloadSha256:string):Promise<FacilitySeal>{
    const parsed=RockSuiteFacilitySealSchema.safeParse(await this.request(this.providers.rockingest,'/internal/v1/climb-seal',{
      schemaVersion:1,contract:'rocksuite.facility-seal.request.v1',idempotencyKey:payload.idempotencyKey,payloadSha256}));
    if(!parsed.success)throw new SourceProofFailure();
    const seal=parsed.data,{evidenceSha256,...unsigned}=seal,now=Date.now(),generated=Date.parse(seal.generatedAt),expires=Date.parse(seal.expiresAt);
    if(canonicalHash(unsigned)!==evidenceSha256||seal.idempotencyKey!==payload.idempotencyKey||seal.payloadSha256!==payloadSha256||
      seal.assemblyId!==payload.assembly.id||seal.dependencySha256!==payload.assembly.dependencySha256||
      generated>now+30000||generated<now-120000||expires<=now||expires>generated+120000||expires<=generated)throw new SourceProofFailure();
    for(const approval of payload.approvals)if(approval.kind==='HUMAN')await this.approvals.verifyReference('rockingest',{
      authorizationId:approval.authorizationId,payloadSha256:approval.payloadSha256,idempotencyKey:approval.requestId,approvingUserId:approval.actorId});
    // A withdrawal reads nothing new; its sources may already be retired.
    if(payload.operation==='UPSERT')for(const source of payload.sources){
      const answer=await this.request(this.providers.archive,'/v1/source-copies/'+source.sourceDocumentId+'/receipt?sha256='+source.sha256);
      if(!answer||typeof answer!=='object'||Array.isArray(answer))throw new SourceProofFailure();
      const receipt=answer as Record<string,unknown>,{receiptSha256,...data}=receipt;
      if(receipt.sourceDocumentId!==source.sourceDocumentId||receipt.sha256!==source.sha256||canonicalHash(data)!==receiptSha256)throw new SourceProofFailure();
    }
    if(Date.now()>=expires)throw new SourceProofFailure();
    return seal;
  }
}
