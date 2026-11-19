import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {validateFacilityContribution,RockSuiteFacilityReceiptSchema,
  type RockSuiteFacilityReceipt,type FacilitySnapshot} from '../../../dist/climbing/facility-contribution.js';
import {canonicalHash} from './canonical-hash.js';
import {SourceProofFailure} from './source-proof.js';
import type {FacilityProof} from './facility-proof.js';
import type {ClimbingStore} from './store.js';

export type FacilityHead={facilityId:string;recordId:string;revision:number;revisionId:string;operation:'UPSERT'|'WITHDRAW'};
export type FacilityAcceptance={recordId:string;recordRevision:number;outcome:RockSuiteFacilityReceipt['outcome'];published:boolean};
/** A refused facility delivery: a stable `code`, plus `detail` the producer can act on (the venue to deliver to, the
 * head it must follow, the venues its identities span). One log line per refusal names the facility and the reason. */
export class FacilityLedgerConflict extends Error{
  constructor(readonly code:string,readonly status:400|409=409,readonly detail:Record<string,unknown>={}){super(code);this.name='FacilityLedgerConflict';}
}
/** No source interpretation: the owner checks rules v1, the producer's seal and lineage, resolves identity by explicit
 * outside identities only, and commits the venue, its head and the receipt in one transaction. */
export class FacilityLedger{
  constructor(private readonly pool:Pool,private readonly store:Pick<ClimbingStore,'acceptFacility'|'facilitySnapshot'>,private readonly proof:FacilityProof){}
  async receipt(idempotencyKey:string,payloadSha256:string):Promise<RockSuiteFacilityReceipt|undefined>{
    const row=(await this.pool.query('SELECT receipt,payload_sha256 FROM climbing.facility_deliveries WHERE idempotency_key=$1',[idempotencyKey])).rows[0];
    if(row&&row.payload_sha256!==payloadSha256)throw new FacilityLedgerConflict('facility_idempotency_conflict',409,{idempotencyKey});
    return row?RockSuiteFacilityReceiptSchema.parse(row.receipt):undefined;
  }
  snapshot():Promise<FacilitySnapshot>{return this.store.facilitySnapshot();}
  async receive(raw:unknown):Promise<RockSuiteFacilityReceipt>{
    // The seal binds the bytes as the producer sent them: parsing must not change their canonical form (trimmed text).
    const hash=canonicalHash(raw),payload=validateFacilityContribution(raw);
    if(canonicalHash(payload)!==hash)throw new FacilityLedgerConflict('facility_payload_not_normalized',400,{facilityId:payload.facilityId});
    const replay=await this.receipt(payload.idempotencyKey,hash);
    if(replay)return replay;
    // Network proof checks must not hold the shared climbing write lock. Receipt, seal lifetime and lineage are checked
    // again after acquiring it.
    const seal=await this.proof.verify(payload,hash);
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const existing=(await client.query('SELECT payload_sha256,receipt FROM climbing.facility_deliveries WHERE idempotency_key=$1',[payload.idempotencyKey])).rows[0];
      if(existing){
        if(existing.payload_sha256!==hash)throw new FacilityLedgerConflict('facility_idempotency_conflict',409,{idempotencyKey:payload.idempotencyKey});
        await client.query('COMMIT');return RockSuiteFacilityReceiptSchema.parse(existing.receipt);
      }
      if(Date.parse(seal.expiresAt)<=Date.now())throw new SourceProofFailure();
      const row=(await client.query('SELECT facility_id,record_id,revision,revision_id,operation FROM climbing.facility_heads WHERE facility_id=$1',
        [payload.facilityId])).rows[0];
      const head:FacilityHead|undefined=row?{facilityId:row.facility_id,recordId:row.record_id,revision:Number(row.revision),
        revisionId:row.revision_id,operation:row.operation}:undefined;
      if(payload.revision!==(head?head.revision+1:1)||payload.previousRevisionId!==(head?.revisionId??null))
        throw new FacilityLedgerConflict('facility_revision_conflict',409,{facilityId:payload.facilityId,revision:payload.revision,
          currentRevision:head?.revision??null,currentRevisionId:head?.revisionId??null});
      if(payload.operation==='WITHDRAW'&&head?.operation!=='UPSERT')
        throw new FacilityLedgerConflict('facility_withdrawal_without_head',409,{facilityId:payload.facilityId,currentOperation:head?.operation??null});
      const accepted=await this.store.acceptFacility(client,payload,head);
      const through=String((await client.query('SELECT coalesce(max(sequence),0)::text value FROM climbing.changes')).rows[0].value);
      const receipt=RockSuiteFacilityReceiptSchema.parse({schemaVersion:1,contract:'rocksuite.facility-receipt.v1',id:randomUUID(),
        idempotencyKey:payload.idempotencyKey,payloadSha256:hash,facilityId:payload.facilityId,recordId:accepted.recordId,
        revision:payload.revision,revisionId:payload.revisionId,operation:payload.operation,outcome:accepted.outcome,
        recordRevision:accepted.recordRevision,published:accepted.published,receivedAt:new Date().toISOString(),through});
      await client.query(`INSERT INTO climbing.facility_deliveries(id,idempotency_key,facility_id,record_id,revision,revision_id,payload_sha256,payload,proof,receipt)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[receipt.id,payload.idempotencyKey,payload.facilityId,accepted.recordId,payload.revision,
        payload.revisionId,hash,JSON.stringify(payload),JSON.stringify(seal),JSON.stringify(receipt)]);
      await client.query(`INSERT INTO climbing.facility_heads(facility_id,record_id,revision,revision_id,operation) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(facility_id) DO UPDATE SET record_id=excluded.record_id,revision=excluded.revision,revision_id=excluded.revision_id,
        operation=excluded.operation`,[payload.facilityId,accepted.recordId,payload.revision,payload.revisionId,payload.operation]);
      await client.query('COMMIT');return receipt;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
}
