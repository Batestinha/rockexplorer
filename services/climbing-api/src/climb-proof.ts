import {RockSuiteClimbSealSchema,type RockSuiteClimbDelivery} from '../../../dist/climbing/climb-delivery.js';
import {boundedJson,SourceProofFailure} from './source-proof.js';
import {canonicalHash} from './canonical-hash.js';
import type {PlatformSourceApproval} from './source-authorization.js';
import type {ClimbProof} from './climb-ledger.js';

type Endpoint={origin:string;token:string};
export class HttpClimbProof implements ClimbProof{
  constructor(private readonly providers:{rockingest:Endpoint;archive:Endpoint;catalog?:Endpoint|undefined},private readonly approvals:Pick<PlatformSourceApproval,'verifyReference'>,
    private readonly transport:typeof fetch=fetch){}
  private async request(provider:Endpoint,path:string,body?:unknown){
    const signal=AbortSignal.timeout(10000);
    return boundedJson(await this.transport(new URL(path,provider.origin),{method:body===undefined?'GET':'POST',redirect:'error',signal,
      headers:{authorization:'Bearer '+provider.token,'content-type':'application/json','cache-control':'no-store'},
      ...(body===undefined?{}:{body:JSON.stringify(body)})}),256*1024,signal);
  }
  async verify(payload:RockSuiteClimbDelivery){
    const payloadSha256=canonicalHash(payload);
    const proof=RockSuiteClimbSealSchema.parse(await this.request(this.providers.rockingest,'/internal/v1/climb-seal',{
      schemaVersion:1,contract:'rocksuite.climb-seal.request.v1',idempotencyKey:payload.idempotencyKey,payloadSha256}));
    const {evidenceSha256,...unsigned}=proof,now=Date.now(),generated=Date.parse(proof.generatedAt),expires=Date.parse(proof.expiresAt);
    if(canonicalHash(unsigned)!==evidenceSha256||proof.idempotencyKey!==payload.idempotencyKey||proof.payloadSha256!==payloadSha256||
      proof.assemblyId!==payload.assembly.id||proof.dependencySha256!==payload.assembly.dependencySha256||
      generated>now+30000||generated<now-120000||expires<=now||expires>generated+120000||expires<=generated)throw new SourceProofFailure();
    for(const approval of payload.approvals)if(approval.kind==='HUMAN')await this.approvals.verifyReference('rockingest',{
      authorizationId:approval.authorizationId,payloadSha256:approval.payloadSha256,idempotencyKey:approval.requestId,approvingUserId:approval.actorId});
    if(payload.operation==='WITHDRAW'){
      if(Date.now()>=expires)throw new SourceProofFailure();
      return proof;
    }
    for(const source of payload.sources){
      const receipt=await this.request(this.providers.archive,'/v1/source-copies/'+source.sourceDocumentId+'/receipt?sha256='+source.sha256) as Record<string,unknown>;
      const {receiptSha256,...data}=receipt;
      if(receipt.sourceDocumentId!==source.sourceDocumentId||receipt.sha256!==source.sha256||canonicalHash(data)!==receiptSha256)throw new SourceProofFailure();
    }
    const assets=new Map(payload.records.flatMap(r=>r.fields.media).filter(m=>m.provider==='CATALOG').map(m=>[m.assetId,m]));
    for(const media of assets.values()){
      if(!this.providers.catalog)throw new SourceProofFailure();
      const receipt=await this.request(this.providers.catalog,'/v1/climb-assets/'+encodeURIComponent(media.assetId)+'/receipt') as Record<string,unknown>;
      const {receiptSha256,...data}=receipt;
      if(receipt.sha256!==media.sha256||receipt.assetId!==media.assetId||receipt.byteSize!==media.byteSize||receipt.mimeType!==media.mimeType||canonicalHash(data)!==receiptSha256)throw new SourceProofFailure();
    }
    if(Date.now()>=expires)throw new SourceProofFailure();
    return proof;
  }
}
