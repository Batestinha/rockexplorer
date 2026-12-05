import {ClimbRulesRefusal,RockSuiteClimbSealSchema,type RockSuiteClimbDelivery} from '../../../dist/climbing/climb-delivery.js';
import {boundedJson,SourceProofFailure} from './source-proof.js';
import {canonicalHash} from './canonical-hash.js';
import type {PlatformSourceApproval} from './source-authorization.js';
import type {ClimbProof} from './climb-ledger.js';
import {ownerHoldsProviderMedia,type HeldProviderMedia} from './held-provider-media.js';

type Endpoint={origin:string;token:string};
export class HttpClimbProof implements ClimbProof{
  constructor(private readonly providers:{rockingest:Endpoint;archive:Endpoint;catalog?:Endpoint|undefined},private readonly approvals:Pick<PlatformSourceApproval,'verifyReference'>,
    private readonly transport:typeof fetch=fetch,private readonly held?:HeldProviderMedia){}
  private async request(provider:Endpoint,path:string,body?:unknown,maximum=256*1024){
    const signal=AbortSignal.timeout(10000);
    try{
      return await boundedJson(await this.transport(new URL(path,provider.origin),{method:body===undefined?'GET':'POST',redirect:'error',signal,
        headers:{authorization:'Bearer '+provider.token,'content-type':'application/json','cache-control':'no-store'},
        ...(body===undefined?{}:{body:JSON.stringify(body)})}),maximum,signal);
    }catch(error){
      // A seal or receipt that times out or cannot be reached is unavailable evidence (503, retried by the producer),
      // not an owner failure (11-19 05:06: the first PENDING_COMPLETION withdrawal answered 500).
      const label=path.includes('climb-seal')?'seal':path.includes('source-copies')?'source_receipt':'catalog_receipt';
      if(error instanceof SourceProofFailure)throw error.reason?error:new SourceProofFailure(error.status,label+'_unavailable');
      throw new SourceProofFailure(503,label+'_unavailable');
    }
  }
  async verify(payload:RockSuiteClimbDelivery){
    const payloadSha256=canonicalHash(payload);
    const primary=payload.records.find(r=>r.id===payload.climbId);
    const scoped=payload.operation==='UPSERT'?(primary?.fields.climb?.processing??[])
      .filter(work=>work.source?.originalPhotoSha256!==undefined):[];
    const assessmentWork=payload.operation==='UPSERT'?(primary?.fields.climb?.processing??[]).filter(work=>work.sourceAssessment):[];
    const proof=RockSuiteClimbSealSchema.parse(await this.request(this.providers.rockingest,'/internal/v1/climb-seal',{
      schemaVersion:1,contract:'rocksuite.climb-seal.request.v1',idempotencyKey:payload.idempotencyKey,payloadSha256},
      scoped.length||assessmentWork.length?2*1024*1024:256*1024));
    const {evidenceSha256,...unsigned}=proof,now=Date.now(),generated=Date.parse(proof.generatedAt),expires=Date.parse(proof.expiresAt);
    if(canonicalHash(unsigned)!==evidenceSha256||proof.idempotencyKey!==payload.idempotencyKey||proof.payloadSha256!==payloadSha256||
      proof.assemblyId!==payload.assembly.id||proof.dependencySha256!==payload.assembly.dependencySha256||
      generated>now+30000||generated<now-120000||expires<=now||expires>generated+120000||expires<=generated)throw new SourceProofFailure(503,'seal_mismatch');
    const bindings=proof.pendingPhotoBindings??[],byKey=new Map(bindings.map(binding=>[binding.key,binding]));
    if(scoped.length&&!proof.pendingPhotoBindings)throw new SourceProofFailure(503,'pending_photo_bindings_unavailable');
    if(byKey.size!==bindings.length||bindings.length!==scoped.length||
      new Set(bindings.map(binding=>binding.catalogAssetId)).size!==bindings.length||scoped.some(({key,source})=>{
        const binding=byKey.get(key);
        return !binding||binding.sourceDocumentId!==source!.sourceDocumentId||binding.sourceSha256!==source!.sourceSha256||
          binding.originalPhotoSha256!==source!.originalPhotoSha256||binding.projectedPhotoSha256!==source!.projectedPhotoSha256;
      }))throw new ClimbRulesRefusal('climb_pending_line_photo_binding_mismatch');
    const assessed=proof.pendingAssessmentBindings??[],byAssessment=new Map(assessed.map(binding=>[binding.key,binding]));
    if(assessmentWork.length&&!proof.pendingAssessmentBindings)throw new SourceProofFailure(503,'pending_assessment_bindings_unavailable');
    if(byAssessment.size!==assessed.length||assessed.length!==assessmentWork.length||assessmentWork.some(work=>{
      const binding=byAssessment.get(work.key);
      return !binding||binding.element!==work.element||canonicalHash(binding.source)!==canonicalHash(work.sourceAssessment)||
        new Set(binding.originals.map(original=>original.id)).size!==binding.originals.length||
        !binding.originals.some(original=>original.kind==='website-assessment-page')||
        canonicalHash(binding.originals)!==binding.source.originalsSha256;
    }))throw new ClimbRulesRefusal('climb_pending_assessment_binding_mismatch');
    for(const approval of payload.approvals)if(approval.kind==='HUMAN')await this.approvals.verifyReference('rockingest',{
      authorizationId:approval.authorizationId,payloadSha256:approval.payloadSha256,idempotencyKey:approval.requestId,approvingUserId:approval.actorId});
    if(payload.operation==='WITHDRAW'){
      if(Date.now()>=expires)throw new SourceProofFailure(503,'seal_expired');
      return proof;
    }
    for(const source of payload.sources){
      const receipt=await this.request(this.providers.archive,'/v1/source-copies/'+source.sourceDocumentId+'/receipt?sha256='+source.sha256) as Record<string,unknown>;
      const {receiptSha256,...data}=receipt;
      if(receipt.sourceDocumentId!==source.sourceDocumentId||receipt.sha256!==source.sha256||canonicalHash(data)!==receiptSha256)throw new SourceProofFailure(503,'source_receipt_mismatch');
    }
    const catalog=payload.records.flatMap(r=>r.fields.media.filter(m=>m.provider==='CATALOG').map(media=>({recordId:r.id,media})));
    const assets=new Map(catalog.map(({media})=>[media.assetId,media]));
    for(const {media} of catalog){
      const same=assets.get(media.assetId)!;
      if(media.sha256!==same.sha256||media.byteSize!==same.byteSize||media.mimeType!==same.mimeType)throw new SourceProofFailure(503,'catalog_media_inconsistent');
    }
    // 2.8.8a (e7 2026-11-21): a delivery may carry the catalog's own map exactly as the owner already holds it on that same
    // record (hotfix-4 sends the provider's SOURCE_MAP object, e.g. 49f143fa on Altos Picos abc1837b). Its evidence is the
    // owner's own snapshot of the catalog, and the catalog keeps such maps outside its climb assets, so it has no
    // climb-asset receipt to give (07:48: 7 receipts for 8 ids → 503 on every retry). Any other occurrence still needs one.
    let held:Awaited<ReturnType<HeldProviderMedia>>=new Map();
    if(this.held&&catalog.length)try{held=await this.held(catalog.map(c=>c.recordId));}catch{held=new Map();}
    const items=[...new Set([...catalog.filter(({recordId,media})=>!ownerHoldsProviderMedia(held.get(recordId),media))
      .map(({media})=>media.assetId),...bindings.map(binding=>binding.catalogAssetId)])];
    const pendingAssets=new Map(bindings.map(binding=>[binding.catalogAssetId,binding]));
    for(let offset=0;offset<items.length;offset+=128){
      if(!this.providers.catalog)throw new SourceProofFailure(503,'catalog_unconfigured');
      const group=items.slice(offset,offset+128);
      const result=group.length===1?[await this.request(this.providers.catalog,'/v1/climb-assets/'+encodeURIComponent(group[0]!)+'/receipt')]:
        await this.request(this.providers.catalog,'/v1/climb-assets/receipts',{ids:group});
      if(!Array.isArray(result)||result.length!==group.length)throw new SourceProofFailure(503,'catalog_receipt_missing');
      const receipts=new Map(result.map(receipt=>[receipt.assetId,receipt]));
      for(const id of group){const receipt=receipts.get(id);if(!receipt)throw new SourceProofFailure(503,'catalog_receipt_missing');
        const media=assets.get(id),pending=pendingAssets.get(id);
        const {receiptSha256,...data}=receipt;
        if(canonicalHash(data)!==receiptSha256||media&&
          (receipt.sha256!==media.sha256||receipt.byteSize!==media.byteSize||receipt.mimeType!==media.mimeType))
          throw new SourceProofFailure(503,'catalog_receipt_mismatch');
        if(pending&&(receipt.schemaVersion!==1||receipt.contract!=='rocksuite.photo-asset.receipt.v1'||
          receipt.sha256!==pending.projectedPhotoSha256||receiptSha256!==pending.catalogReceiptSha256||
          receipt.mimeType!=='image/jpeg'||!Number.isSafeInteger(receipt.byteSize)||receipt.byteSize<1||receipt.byteSize>32*1024**2||
          ![receipt.width,receipt.height].every(side=>Number.isSafeInteger(side)&&side>0)))
          throw new ClimbRulesRefusal('climb_pending_line_catalog_receipt_mismatch');
      }
    }
    if(Date.now()>=expires)throw new SourceProofFailure(503,'seal_expired');
    return proof;
  }
}
