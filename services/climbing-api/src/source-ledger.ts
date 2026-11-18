import {WithdrawalWithoutRecord} from '../../../dist/climbing/record-state.js';
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {ApprovedFactsEnvelopeV2Schema,RockdevReviewedFactsV1Schema,ApprovedDeliveryReceiptV2Schema,reviewedFactHashInput,
  type ReviewedFactsEnvelope,type ReviewedFactRevisionV1} from '../../../dist/climbing/spatial-observations.js';
import {canonicalHash} from './canonical-hash.js';
import type {CoreActor} from './store.js';
import type {SourceProof} from './source-proof.js';

/** A refused delivery says which fact it refused and why, so a producer's revision fork can be traced (2026-11-10). */
export type SourceLedgerConflictDetail={sourceSystem:string;sourceId:string;idempotencyKey:string;observationId?:string;revisionId?:string;
  sourceSubjectId?:string;field?:string;recordId?:string;contributionKey?:string;revision?:number;expectedPreviousRevisionId?:string|null;currentRevisionId?:string|null;currentRevision?:number|null;
  /** Approach verification: the comparison chunk and the rule it failed. */
  chunkId?:string;reason?:string};
export class SourceLedgerConflict extends Error{
  constructor(readonly code:string,readonly status:400|409|410=409,readonly detail?:SourceLedgerConflictDetail){super(code);}
}
export type DeliveryAuthority={kind:'HUMAN'|'SYSTEM';authorizationId:string;actor:CoreActor;recheck:()=>Promise<SourceProof>};
export type SourceProjection=(client:PoolClient,input:{payload:ReviewedFactsEnvelope;subjects:string[];actor:CoreActor})=>Promise<void>;
const fail=(code:string,status:400|409=409,detail?:SourceLedgerConflictDetail):never=>{throw new SourceLedgerConflict(code,status,detail);};

/** A payload's dependency order is independent of the producer's array order.
 * Unknown external predecessors are still rejected by the transaction below. */
function orderedFacts(payload:ReviewedFactsEnvelope):ReviewedFactRevisionV1[]{
  const byRevision=new Map(payload.facts.map(f=>[f.revisionId,f])),done=new Set<string>(),visiting=new Set<string>(),ordered:ReviewedFactRevisionV1[]=[];
  const visit=(fact:ReviewedFactRevisionV1)=>{
    if(done.has(fact.revisionId))return;
    if(visiting.has(fact.revisionId))fail('fact_lineage_cycle');
    visiting.add(fact.revisionId);
    const dependencies=[fact.previousRevisionId,...fact.derivation.inputs.filter(i=>i.sourceSystem===payload.sourceSystem&&i.sourceId===payload.sourceId).map(i=>i.revisionId)];
    for(const id of dependencies){const dependency=id?byRevision.get(id):undefined;if(dependency)visit(dependency);}
    visiting.delete(fact.revisionId);done.add(fact.revisionId);ordered.push(fact);
  };
  for(const fact of payload.facts)visit(fact);return ordered;
}

/** Facts, canonical projection, audience changes and acknowledgement commit in
 * the same owner transaction. There is no successful accept-only fallback. */
export class SourceFactLedger{
  constructor(private readonly pool:Pool,private readonly project:SourceProjection){}
  private async refuseMissingPredecessor(payload:{sourceSystem:string;sourceId:string;idempotencyKey:string},
    ordered:ReviewedFactRevisionV1[]){
    const replay=(await this.pool.query(`SELECT payload_sha256 FROM climbing.source_deliveries
      WHERE source_system=$1 AND source_id=$2 AND idempotency_key=$3`,[payload.sourceSystem,payload.sourceId,payload.idempotencyKey])).rows[0];
    if(replay)return;
    const heads=new Map<string,number>();
    for(const fact of ordered){
      if((await this.pool.query(`SELECT 1 FROM climbing.source_revisions WHERE source_system=$1 AND source_id=$2 AND revision_id=$3`,
        [payload.sourceSystem,payload.sourceId,fact.revisionId])).rowCount)continue;
      let revision=heads.get(fact.observationId);
      if(revision===undefined){
        const previous=(await this.pool.query(`SELECT revision FROM climbing.current_source_facts
          WHERE source_system=$1 AND source_id=$2 AND observation_id=$3`,[payload.sourceSystem,payload.sourceId,fact.observationId])).rows[0];
        revision=previous?Number(previous.revision):0;
      }
      if(fact.revision>revision+1)fail('fact_predecessor_missing',409,{sourceSystem:payload.sourceSystem,sourceId:payload.sourceId,
        idempotencyKey:payload.idempotencyKey,observationId:fact.observationId,revisionId:fact.revisionId,sourceSubjectId:fact.sourceSubjectId,
        field:fact.field,revision:fact.revision,expectedPreviousRevisionId:fact.previousRevisionId??null,currentRevisionId:null,currentRevision:revision});
      heads.set(fact.observationId,Math.max(revision,fact.revision));
    }
  }
  async receive(raw:ReviewedFactsEnvelope,authority:DeliveryAuthority){
    const payload=raw.sourceSystem==='ROCKDEV'?RockdevReviewedFactsV1Schema.parse(raw):ApprovedFactsEnvelopeV2Schema.parse(raw);
    const hash=canonicalHash(payload);
    if(authority.kind==='HUMAN'&&(authority.actor.id!==payload.submittedByUserId||payload.facts.some(f=>f.approval.kind==='system_derivation')))
      fail('delivery_actor_mismatch',400);
    if(authority.kind==='SYSTEM'&&(payload.sourceSystem!=='CLIMBING_INGEST'||authority.actor.id!=='service:rockingest'||payload.facts.some(f=>f.approval.kind!=='system_derivation')))
      fail('delivery_system_authority_mismatch',400);
    if(authority.actor.decisionId!==authority.authorizationId)fail('delivery_decision_mismatch',400);
    for(const fact of payload.facts)if(canonicalHash(reviewedFactHashInput(fact))!==fact.factSha256)fail('fact_hash_mismatch',400);
    const ordered=orderedFacts(payload);
    // A delivery whose earlier revision has not arrived is refused below in any
    // case, but only after the global write lock and the remote proof recheck.
    // The producer retries such deliveries until the predecessor lands, so the
    // refusal used to hold every owner write for seconds each time (48 refusals
    // in 20 min, 2026-11-08). Refuse it before the lock when it is already
    // certain; the locked checks below still decide every accepted delivery.
    await this.refuseMissingPredecessor(payload,ordered);
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      // Queueing behind another writer cannot turn a stale approval into a
      // current decision. Replay also passes this check before returning data.
      const proof=await authority.recheck();
      const existing=(await client.query(`SELECT payload_sha256,receipt FROM climbing.source_deliveries
        WHERE source_system=$1 AND source_id=$2 AND idempotency_key=$3`,[payload.sourceSystem,payload.sourceId,payload.idempotencyKey])).rows[0];
      if(existing){if(existing.payload_sha256!==hash)fail('delivery_idempotency_conflict');
        await client.query('COMMIT');return ApprovedDeliveryReceiptV2Schema.parse(existing.receipt);}
      const id=randomUUID(),receivedAt=new Date().toISOString(),subjects=new Set<string>();
      for(const fact of ordered){
        const at=(current?:{revision_id?:string;revision?:string|number}|undefined):SourceLedgerConflictDetail=>({sourceSystem:payload.sourceSystem,
          sourceId:payload.sourceId,idempotencyKey:payload.idempotencyKey,observationId:fact.observationId,revisionId:fact.revisionId,
          sourceSubjectId:fact.sourceSubjectId,field:fact.field,revision:fact.revision,expectedPreviousRevisionId:fact.previousRevisionId??null,
          currentRevisionId:current?.revision_id??null,currentRevision:current?.revision===undefined?null:Number(current.revision)});
        const duplicate=(await client.query(`SELECT fact_sha256 FROM climbing.source_revisions
          WHERE source_system=$1 AND source_id=$2 AND revision_id=$3`,[payload.sourceSystem,payload.sourceId,fact.revisionId])).rows[0];
        if(duplicate){if(duplicate.fact_sha256!==fact.factSha256)fail('fact_revision_conflict',409,{...at({revision_id:fact.revisionId}),currentRevisionId:fact.revisionId});continue;}
        const previous=(await client.query(`SELECT * FROM climbing.current_source_facts
          WHERE source_system=$1 AND source_id=$2 AND observation_id=$3`,[payload.sourceSystem,payload.sourceId,fact.observationId])).rows[0];
        if(!previous&&fact.revision!==1)fail('fact_predecessor_missing',409,at());
        if(previous&&(Number(previous.revision)+1!==fact.revision||previous.revision_id!==fact.previousRevisionId))
          fail(fact.revision>Number(previous.revision)+1?'fact_predecessor_missing':'fact_revision_conflict',409,at(previous));
        if(previous&&(previous.source_subject_id!==fact.sourceSubjectId||previous.field!==fact.field))fail('fact_identity_conflict',409,at(previous));
        if(previous?.scanner_derived&&!fact.derivation.scannerDerived)fail('fact_lineage_conflict');
        for(const input of fact.derivation.inputs){
          const ancestor=(await client.query(`SELECT scanner_derived FROM climbing.source_revisions
            WHERE source_system=$1 AND source_id=$2 AND observation_id=$3 AND revision_id=$4`,
            [input.sourceSystem,input.sourceId,input.observationId,input.revisionId])).rows[0];
          if(!ancestor)fail('fact_lineage_unavailable');
          if(ancestor.scanner_derived&&!fact.derivation.scannerDerived)fail('fact_lineage_conflict');
        }
        await client.query(`INSERT INTO climbing.source_revisions(source_system,source_id,observation_id,revision_id,revision,
          previous_revision_id,source_subject_id,field,scanner_derived,fact_sha256,fact,delivery_id,received_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [payload.sourceSystem,payload.sourceId,fact.observationId,fact.revisionId,fact.revision,fact.previousRevisionId,
            fact.sourceSubjectId,fact.field,fact.derivation.scannerDerived,fact.factSha256,JSON.stringify(fact),id,receivedAt]);
        await client.query(`INSERT INTO climbing.source_heads(source_system,source_id,observation_id,revision_id) VALUES($1,$2,$3,$4)
          ON CONFLICT(source_system,source_id,observation_id) DO UPDATE SET revision_id=excluded.revision_id`,
          [payload.sourceSystem,payload.sourceId,fact.observationId,fact.revisionId]);
        subjects.add(fact.sourceSubjectId);
      }
      // Failure to resolve any affected canonical record rolls back the facts,
      // not merely a best-effort asynchronous materialized view.
      if(subjects.size)try{await this.project(client,{payload,subjects:[...subjects],actor:authority.actor});}
      catch(error){
        // Withdrawing what the owner never held cannot succeed on a retry: refuse it as such (2026-11-10).
        if(error instanceof WithdrawalWithoutRecord)fail('withdrawal_without_record',409,{sourceSystem:payload.sourceSystem,sourceId:payload.sourceId,
          idempotencyKey:payload.idempotencyKey,recordId:error.recordId,contributionKey:error.contributionKey,
          sourceSubjectId:error.contributionKey.split(':').at(-1)??error.contributionKey});
        throw error;
      }
      const through=Number((await client.query('SELECT coalesce(max(sequence),0) sequence FROM climbing.source_revisions')).rows[0].sequence);
      const receipt=ApprovedDeliveryReceiptV2Schema.parse({schemaVersion:2,contract:'catalog.approved-delivery.receipt.v2',id,
        payloadSha256:hash,idempotencyKey:payload.idempotencyKey,receivedAt,revisionIds:payload.facts.map(f=>f.revisionId),through});
      await client.query(`INSERT INTO climbing.source_deliveries(id,source_system,source_id,authorization_id,idempotency_key,
        payload_sha256,payload,authority,actor,proof,receipt,received_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [id,payload.sourceSystem,payload.sourceId,authority.authorizationId,payload.idempotencyKey,hash,JSON.stringify(payload),
          authority.kind,authority.actor.id,JSON.stringify(proof),JSON.stringify(receipt),receivedAt]);
      await client.query('COMMIT');return receipt;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
}
