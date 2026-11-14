import {ReviewedFactsDeliveryV1Schema,reviewedFactHashInput} from '../../../dist/climbing/spatial-observations.js';
import type {PlatformSourceApproval} from './source-authorization.js';
import {SourceAuthorizationFailure} from './source-authorization.js';
import type {SourceProofProvider} from './source-proof.js';
import {SourceFactLedger,SourceLedgerConflict} from './source-ledger.js';
import {canonicalHash} from './canonical-hash.js';
const sourceSet=(sources:readonly {sourceDocumentId:string;sha256:string}[])=>canonicalHash([...sources].sort((a,b)=>a.sourceDocumentId.localeCompare(b.sourceDocumentId)));

/** Existing producer envelopes remain unchanged. Authentication of the producer
 * transport happens before this service; neither that key nor a body field can
 * assert a human decision. System-derived facts retain an explicit machine actor. */
export class SourceIntake{
  constructor(private readonly ledger:Pick<SourceFactLedger,'receive'>,
    private readonly approvals:Pick<PlatformSourceApproval,'verify'>,private readonly proofs:SourceProofProvider){}
  async receive(producer:'rockingest'|'rockdev',mode:'HUMAN'|'SYSTEM',raw:unknown){
    if(producer==='rockingest')throw new SourceLedgerConflict('raw_fact_delivery_retired',410);
    const {authorizationId,payload}=ReviewedFactsDeliveryV1Schema.parse(raw);
    if(mode!=='HUMAN'||payload.facts.some(f=>f.approval.kind==='system_derivation'))throw new SourceAuthorizationFailure(400);
    for(const fact of payload.facts)if(canonicalHash(reviewedFactHashInput(fact))!==fact.factSha256)throw new SourceLedgerConflict('fact_hash_mismatch',400);
    const approval=mode==='HUMAN'?await this.approvals.verify(authorizationId,payload):null;
    const first=await this.proofs.verify(authorizationId,payload);
    return this.ledger.receive(payload,{kind:mode,authorizationId,
      actor:{id:approval?.actorId??'service:rockingest',decisionId:authorizationId},
      recheck:async()=>{
        const current=await this.proofs.verify(authorizationId,payload);
        if(sourceSet(current.sources)!==sourceSet(first.sources))throw new SourceAuthorizationFailure(503);
        if(mode==='HUMAN')await this.approvals.verify(authorizationId,payload);
        return current;
      }});
  }
}
