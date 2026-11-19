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
    try{
      return await boundedJson(await this.transport(new URL(path,provider.origin),{method:body===undefined?'GET':'POST',redirect:'error',signal,
        headers:{authorization:'Bearer '+provider.token,'content-type':'application/json','cache-control':'no-store'},
        ...(body===undefined?{}:{body:JSON.stringify(body)})}),256*1024,signal);
    }catch(error){
      // A seal or receipt that times out or cannot be reached is unavailable evidence (503, retried by the producer),
      // not an owner failure (11-19 05:06: the first PENDING_COMPLETION withdrawal answered 500).
      if(error instanceof SourceProofFailure)throw error;
      throw new SourceProofFailure();
    }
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
    const catalogMedia=payload.records.flatMap(r=>r.fields.media).filter(m=>m.provider==='CATALOG');
    const assets=new Map(catalogMedia.map(m=>[m.assetId,m]));
    for(const media of catalogMedia){
      const same=assets.get(media.assetId)!;
      if(media.sha256!==same.sha256||media.byteSize!==same.byteSize||media.mimeType!==same.mimeType)throw new SourceProofFailure();
    }
    const items=[...assets.values()];
    for(let offset=0;offset<items.length;offset+=128){
      if(!this.providers.catalog)throw new SourceProofFailure();
      const group=items.slice(offset,offset+128);
      const result=group.length===1?[await this.request(this.providers.catalog,'/v1/climb-assets/'+encodeURIComponent(group[0]!.assetId)+'/receipt')]:
        await this.request(this.providers.catalog,'/v1/climb-assets/receipts',{ids:group.map(m=>m.assetId)});
      if(!Array.isArray(result)||result.length!==group.length)throw new SourceProofFailure();
      const receipts=new Map(result.map(receipt=>[receipt.assetId,receipt]));
      for(const media of group){const receipt=receipts.get(media.assetId);if(!receipt)throw new SourceProofFailure();
        const {receiptSha256,...data}=receipt;
        if(receipt.sha256!==media.sha256||receipt.byteSize!==media.byteSize||receipt.mimeType!==media.mimeType||canonicalHash(data)!==receiptSha256)throw new SourceProofFailure();
      }
    }
    if(Date.now()>=expires)throw new SourceProofFailure();
    return proof;
  }
}
