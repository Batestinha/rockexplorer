import {z} from 'zod';
import {RockdevReviewSealV1Schema,RockingestApprovalSealV2Schema,type ReviewedFactsEnvelope} from '../../../dist/climbing/spatial-observations.js';
import {canonicalHash} from './canonical-hash.js';

export class SourceProofFailure extends Error{
  /** `reason` (2.8.8a) names the failed check for the owner's log only; the response body stays source_evidence_unavailable. */
  constructor(readonly status:400|503=503,readonly reason?:string){super('Source evidence could not be verified');}
}
export type SourceProof={evidenceSha256:string;sources:{sourceDocumentId:string;sha256:string}[]};
export interface SourceProofProvider{verify(authorizationId:string,payload:ReviewedFactsEnvelope):Promise<SourceProof>}
type Endpoint={origin:string;token:string};
const Hash=z.string().regex(/^[a-f0-9]{64}$/u);
const CopyReceipt=z.object({contract:z.literal('topomare.rockdb.source-copy.v1'),sourceDocumentId:z.string().uuid(),sha256:Hash,
  sizeBytes:z.number().int().nonnegative().safe(),objectKey:z.string().max(256),verifiedAt:z.string().datetime({offset:true}),receiptSha256:Hash}).strict();

function endpoint(value:Endpoint):Endpoint{
  const url=new URL(value.origin);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||
    value.token.length<32||value.token.length>4096||/[\s\x00-\x1f\x7f]/u.test(value.token))throw Error('Invalid evidence provider configuration');
  return {origin:url.origin,token:value.token};
}
export async function boundedJson(response:Response,maximum:number,signal:AbortSignal){
  if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/json'){
    await response.body?.cancel();throw new SourceProofFailure();
  }
  const reader=response.body?.getReader();if(!reader)throw new SourceProofFailure();
  const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const chunk=await reader.read();signal.throwIfAborted();if(chunk.done)break;
    size+=chunk.value.byteLength;if(size>maximum)throw new SourceProofFailure();chunks.push(chunk.value);}}
  finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

/** These are the producers' existing versioned proof endpoints. The core never
 * reads their databases or mounts their source storage. The archive receipt
 * confirms retained bytes; it does not replace the producer's fresh seal. */
export class HttpSourceProof implements SourceProofProvider{
  private readonly rockingest:Endpoint;
  private readonly rockdev:Endpoint;
  private readonly archive:Endpoint;
  constructor(input:{rockingest:Endpoint;rockdev:Endpoint;archive:Endpoint},private readonly transport:typeof fetch=fetch){
    this.rockingest=endpoint(input.rockingest);this.rockdev=endpoint(input.rockdev);this.archive=endpoint(input.archive);
  }
  private async request(provider:Endpoint,path:string,maximum:number,deadline:AbortSignal,body?:unknown){
    const signal=AbortSignal.any([deadline,AbortSignal.timeout(10000)]);
    return boundedJson(await this.transport(provider.origin+path,{method:body===undefined?'GET':'POST',redirect:'error',signal,
      headers:{authorization:'Bearer '+provider.token,accept:'application/json','content-type':'application/json','cache-control':'no-store'},
      ...(body===undefined?{}:{body:JSON.stringify(body)})}),maximum,signal);
  }
  async original(documentId:string,sha256:string,range?:string){
    const id=z.string().uuid().parse(documentId),sha=z.string().regex(/^[a-f0-9]{64}$/u).parse(sha256);
    return this.transport(this.archive.origin+'/v1/source-copies/'+id+'/content?sha256='+sha,{redirect:'error',
      headers:{authorization:'Bearer '+this.archive.token,...(range?{range}:{})}});
  }
  async verify(authorizationId:string,payload:ReviewedFactsEnvelope):Promise<SourceProof>{
    const binding={authorizationId,payloadSha256:canonicalHash(payload),idempotencyKey:payload.idempotencyKey};
    const deadline=AbortSignal.timeout(30000);
    try{
      const proof=payload.sourceSystem==='ROCKDEV'
        ?RockdevReviewSealV1Schema.parse(await this.request(this.rockdev,'/internal/v1/reviewed-facts/seal',8192,deadline,
          {...binding,schemaVersion:1,contract:'rockdev.review-seal.request.v1'}))
        :RockingestApprovalSealV2Schema.parse(await this.request(this.rockingest,'/internal/v2/approval-seal',128*1024,deadline,
          {...binding,schemaVersion:2,contract:'rockingest.approval-seal.request.v2'}));
      const {evidenceSha256,...unsigned}=proof,now=Date.now(),generated=Date.parse(proof.generatedAt),expires=Date.parse(proof.expiresAt);
      if(canonicalHash(unsigned)!==evidenceSha256||proof.authorizationId!==authorizationId||proof.payloadSha256!==binding.payloadSha256||
        proof.idempotencyKey!==payload.idempotencyKey||proof.sourceDocumentId!==payload.sourceDocumentId||proof.sourceSha256!==payload.sourceSha256||
        proof.approvingUserId!==payload.submittedByUserId||proof.factCount!==payload.facts.length||
        generated>now+30000||generated<now-120000||expires<=now||expires>generated+120000||expires<=generated)
        throw new SourceProofFailure();
      if('sourceId' in proof){
        if(proof.sourceId!==payload.sourceId)throw new SourceProofFailure();
        // Rockdev's retained snapshot is the source. A protected photo/topo
        // reference is not permission to expose its bytes to a viewer.
        if(payload.facts.some(f=>f.approval.kind!=='field_review'||f.sourceVersionId!==payload.sourceDocumentId||
          f.citation.sourceDocumentId!==payload.sourceDocumentId||f.approval.documentId!==payload.sourceDocumentId||
          f.citation.evidenceSha256!==payload.sourceSha256))throw new SourceProofFailure(400);
        return {evidenceSha256,sources:[{sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256}]};
      }
      const expected=new Set([payload.sourceDocumentId,...payload.facts.flatMap(f=>[f.sourceVersionId,f.approval.documentId,f.citation.sourceDocumentId])]);
      if(proof.sources.length!==expected.size||new Set(proof.sources.map(s=>s.sourceDocumentId)).size!==expected.size||
        proof.sources.some(s=>!expected.has(s.sourceDocumentId))||
        !proof.sources.some(s=>s.sourceDocumentId===payload.sourceDocumentId&&s.sha256===payload.sourceSha256))throw new SourceProofFailure();
      for(const source of proof.sources){
        const receipt=CopyReceipt.parse(await this.request(this.archive,'/v1/source-copies/'+source.sourceDocumentId+'/receipt?sha256='+source.sha256,4096,deadline));
        const {receiptSha256,...original}=receipt;
        if(receipt.sourceDocumentId!==source.sourceDocumentId||receipt.sha256!==source.sha256||
          receipt.objectKey!=='source-copies/objects/'+source.sha256||canonicalHash(original)!==receiptSha256)throw new SourceProofFailure();
      }
      if(Date.now()>=expires)throw new SourceProofFailure();
      return {evidenceSha256,sources:proof.sources};
    }catch(error){if(error instanceof SourceProofFailure)throw error;throw new SourceProofFailure();}
  }
}
