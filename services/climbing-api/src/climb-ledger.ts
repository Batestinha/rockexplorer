import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {RockSuiteClimbDeliverySchema,validateCurrentClimbDelivery,RockSuiteClimbReceiptSchema,missingClimbElements,
  type RockSuiteClimbDelivery} from '../../../dist/climbing/climb-delivery.js';
import {canonicalHash} from './canonical-hash.js';
import {SourceLedgerConflict} from './source-ledger.js';
import {SourceProofFailure} from './source-proof.js';
import type {ClimbingStore} from './store.js';

export interface ClimbProof {verify(payload:RockSuiteClimbDelivery):Promise<unknown>}
/** No source interpretation: the receipt commits with the assembled records. */
export class ClimbLedger{
  constructor(private readonly pool:Pool,private readonly store:Pick<ClimbingStore,'acceptClimb'>,private readonly proof:ClimbProof){}
  async receipt(id:string,hash:string){
    const row=(await this.pool.query('SELECT receipt,payload_sha256 FROM climbing.climb_deliveries WHERE idempotency_key=$1',[id])).rows[0];
    if(row&&row.payload_sha256!==hash)throw new SourceLedgerConflict('climb_idempotency_conflict');
    return row?RockSuiteClimbReceiptSchema.parse(row.receipt):undefined;
  }
  async receive(raw:unknown){
    const payload=RockSuiteClimbDeliverySchema.parse(raw),hash=canonicalHash(payload);
    const replay=await this.receipt(payload.idempotencyKey,hash);
    if(replay)return replay;
    validateCurrentClimbDelivery(payload);
    // Network proof checks must not hold the shared climbing write lock. The
    // immutable receipt and revision are checked again after acquiring it.
    const proof=await this.proof.verify(payload);
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const existing=(await client.query('SELECT payload_sha256,receipt FROM climbing.climb_deliveries WHERE idempotency_key=$1',[payload.idempotencyKey])).rows[0];
      if(existing){
        if(existing.payload_sha256!==hash)throw new SourceLedgerConflict('climb_idempotency_conflict');
        await client.query('COMMIT');return RockSuiteClimbReceiptSchema.parse(existing.receipt);
      }
      if(proof&&typeof proof==='object'&&'expiresAt' in proof&&
        (!Number.isFinite(Date.parse(String(proof.expiresAt)))||Date.parse(String(proof.expiresAt))<=Date.now()))throw new SourceProofFailure();
      const head=(await client.query('SELECT revision,revision_id,context_ids FROM climbing.climb_heads WHERE source_id=$1 AND climb_id=$2',
        [payload.sourceId,payload.climbId])).rows[0];
      if(payload.revision!==(head?Number(head.revision)+1:1)||payload.previousRevisionId!==(head?.revision_id??null))
        throw new SourceLedgerConflict('climb_revision_conflict');
      const nextContext=payload.operation==='UPSERT'?payload.records.filter(r=>r.id!==payload.climbId).map(r=>r.id):[];
      const obsolete=((head?.context_ids??[]) as string[]).filter(id=>!nextContext.includes(id));
      if(obsolete.some(id=>!payload.releaseContextIds.includes(id))||payload.releaseContextIds.some(id=>!obsolete.includes(id)))
        throw new SourceLedgerConflict('climb_context_withdrawal_required');
      const shared=(await client.query(`SELECT DISTINCT unnest(context_ids) id FROM climbing.climb_heads
        WHERE source_id=$1 AND climb_id<>$2 AND operation='UPSERT' AND context_ids&&$3::text[]`,
        [payload.sourceId,payload.climbId,payload.releaseContextIds])).rows.map(r=>r.id as string);
      await this.store.acceptClimb(client,payload,payload.releaseContextIds.filter(id=>!shared.includes(id)));
      const through=String((await client.query('SELECT coalesce(max(sequence),0)::text value FROM climbing.changes')).rows[0].value);
      const climb=payload.records.find(r=>r.id===payload.climbId)!;
      const receipt=RockSuiteClimbReceiptSchema.parse({schemaVersion:1,contract:'rocksuite.climb-receipt.v1',id:randomUUID(),
        idempotencyKey:payload.idempotencyKey,payloadSha256:hash,climbId:payload.climbId,revisionId:payload.revisionId,revision:payload.revision,
        operation:payload.operation,complete:missingClimbElements({...climb.fields,id:climb.id,revision:climb.revision}).length===0,
        receivedAt:new Date().toISOString(),through});
      await client.query(`INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,payload_sha256,payload,proof,receipt)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[receipt.id,payload.idempotencyKey,payload.sourceId,payload.climbId,payload.revision,payload.revisionId,
        hash,JSON.stringify(payload),JSON.stringify(proof),JSON.stringify(receipt)]);
      await client.query(`INSERT INTO climbing.climb_heads(source_id,climb_id,revision,revision_id,operation,context_ids)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(source_id,climb_id) DO UPDATE SET
        revision=excluded.revision,revision_id=excluded.revision_id,operation=excluded.operation,context_ids=excluded.context_ids`,
        [payload.sourceId,payload.climbId,payload.revision,payload.revisionId,payload.operation,nextContext]);
      await client.query('COMMIT');return receipt;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
}
