import {DeliveryPageSchema,DeliveryCommitSchema,DELIVERY_PAGE_BYTES} from '../../../dist/climbing/delivery-pages.js';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {RockSuiteClimbDeliverySchema,validateCurrentClimbDelivery,RockSuiteClimbReceiptSchema,ClimbRulesRefusal,
  CLIMB_RULES_VERSION,type ClimbDeliveryCapabilities,type RockSuiteClimbDelivery} from '../../../dist/climbing/climb-delivery.js';
import type {ClimbDocumentaryCapability} from '../../../dist/climbing/documentary-capability.js';
import {isCliffPlacementMark} from '../../../dist/climbing/unverified.js';
import {canonicalHash} from './canonical-hash.js';
import {SourceLedgerConflict} from './source-ledger.js';
import {SourceProofFailure} from './source-proof.js';
import type {ClimbingStore} from './store.js';

export interface ClimbProof {verify(payload:RockSuiteClimbDelivery):Promise<unknown>}
/** Approach geometry is accepted only against the owner's own ledger of issued Valhalla evidence. */
export interface ApproachProof {verify(payload:RockSuiteClimbDelivery):Promise<string[]>;
  markReferenced(client:Pick<PoolClient,'query'>,proofs:readonly string[],deliveryId:string):Promise<void>}
/** No source interpretation: the receipt commits with the assembled records. */
export class ClimbLedger{
  constructor(private readonly pool:Pool,private readonly store:Pick<ClimbingStore,'acceptClimb'>,private readonly proof:ClimbProof,
    private readonly approaches:ApproachProof,private readonly options:{unverifiedReadings?:boolean;sketchParkings?:boolean;guideDrawings?:boolean;documentaryPhotos?:boolean;approachPassages?:boolean;approachRocks?:boolean;pendingSourceLines?:boolean;pendingSourceAssessments?:boolean;markedCliffPlacement?:boolean;markedPublicReview?:boolean;guideOccurrences?:boolean}={}){}
  capabilities():ClimbDeliveryCapabilities{
    const markedPublicReview=Boolean(this.options.unverifiedReadings&&this.options.markedPublicReview);
    return {contract:'rocksuite.climb-delivery-capabilities.v1',rulesVersion:this.options.guideOccurrences?CLIMB_RULES_VERSION:this.options.pendingSourceAssessments?9:8,
      ...(this.options.guideOccurrences?{guideOccurrences:true}:{}),
      ...(this.options.pendingSourceAssessments?{pendingSourceAssessments:true}:{}),
      pendingSourceLines:Boolean(this.options.pendingSourceLines),
      markedCliffPlacement:markedPublicReview&&Boolean(this.options.markedCliffPlacement),markedPublicReview};
  }
  documentaryCapability():ClimbDocumentaryCapability{
    return {contract:'rocksuite.climb-delivery-documentary-capability.v1',documentaryPhotos:Boolean(this.options.documentaryPhotos)};
  }
  async receipt(id:string,hash:string){
    const row=(await this.pool.query('SELECT receipt,payload_sha256 FROM climbing.climb_deliveries WHERE idempotency_key=$1',[id])).rows[0];
    if(row&&row.payload_sha256!==hash)throw new SourceLedgerConflict('climb_idempotency_conflict');
    return row?RockSuiteClimbReceiptSchema.parse(row.receipt):undefined;
  }
  async stagePage(raw:unknown){
    const page=DeliveryPageSchema.parse(raw),bytes=Buffer.from(page.data,'base64');
    if(bytes.toString('base64')!==page.data||bytes.length>DELIVERY_PAGE_BYTES||page.index<page.pageCount-1&&bytes.length!==DELIVERY_PAGE_BYTES||
      createHash('sha256').update(bytes).digest('hex')!==page.sha256)throw new SourceLedgerConflict('delivery_page_integrity');
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[page.idempotencyKey]);
      const existing=(await client.query('SELECT payload_sha256 FROM climbing.climb_deliveries WHERE idempotency_key=$1',[page.idempotencyKey])).rows[0];
      if(existing){if(existing.payload_sha256!==page.payloadSha256)throw new SourceLedgerConflict('climb_idempotency_conflict');}
      else{
        await client.query(`DELETE FROM climbing.delivery_page_sets WHERE id IN (SELECT id FROM climbing.delivery_page_sets WHERE created_at<now()-interval '7 days' AND id<>$1 ORDER BY created_at LIMIT 2)`,[page.idempotencyKey]);
        await client.query('INSERT INTO climbing.delivery_page_sets(id,payload_sha256,wire_sha256,page_count) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [page.idempotencyKey,page.payloadSha256,page.wireSha256,page.pageCount]);
        const set=(await client.query('SELECT * FROM climbing.delivery_page_sets WHERE id=$1',[page.idempotencyKey])).rows[0];
        if(set.payload_sha256!==page.payloadSha256||set.wire_sha256!==page.wireSha256||set.page_count!==page.pageCount)throw new SourceLedgerConflict('delivery_page_binding');
        const inserted=await client.query('INSERT INTO climbing.delivery_pages(id,ordinal,sha256,bytes) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [page.idempotencyKey,page.index,page.sha256,bytes]);
        if(!inserted.rowCount&&(await client.query('SELECT sha256 FROM climbing.delivery_pages WHERE id=$1 AND ordinal=$2',[page.idempotencyKey,page.index])).rows[0]?.sha256!==page.sha256)
          throw new SourceLedgerConflict('delivery_page_conflict');
      }
      await client.query('COMMIT');return {index:page.index,sha256:page.sha256};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  async commitPages(raw:unknown){
    const binding=DeliveryCommitSchema.parse(raw),replay=await this.receipt(binding.idempotencyKey,binding.payloadSha256);
    if(replay)return replay;
    const parts=(await this.pool.query<{ordinal:number;bytes:Buffer}>(`SELECT p.ordinal,p.bytes FROM climbing.delivery_pages p
      JOIN climbing.delivery_page_sets s USING(id) WHERE id=$1 AND s.payload_sha256=$2 AND s.wire_sha256=$3 AND s.page_count=$4
      ORDER BY p.ordinal`,[binding.idempotencyKey,binding.payloadSha256,binding.wireSha256,binding.pageCount])).rows;
    if(parts.length!==binding.pageCount||parts.some((p,i)=>p.ordinal!==i)){
      const committed=await this.receipt(binding.idempotencyKey,binding.payloadSha256);if(committed)return committed;
      throw new SourceLedgerConflict('delivery_pages_incomplete');
    }
    const bytes=Buffer.concat(parts.map(p=>p.bytes));
    if(createHash('sha256').update(bytes).digest('hex')!==binding.wireSha256)throw new SourceLedgerConflict('delivery_page_integrity');
    const payload=RockSuiteClimbDeliverySchema.parse(JSON.parse(bytes.toString('utf8')));
    if(payload.idempotencyKey!==binding.idempotencyKey||canonicalHash(payload)!==binding.payloadSha256)throw new SourceLedgerConflict('delivery_page_binding');
    return this.receive(payload);
  }
  async receive(raw:unknown){
    const payload=RockSuiteClimbDeliverySchema.parse(raw),hash=canonicalHash(payload);
    const replay=await this.receipt(payload.idempotencyKey,hash);
    if(replay)return replay;
    // Readers ship independently of writer admission. Unchanged/replayed receipts are returned above, even when off.
    if(payload.operation==='UPSERT'){
      if(!this.options.guideOccurrences&&payload.assembly.rulesVersion===10)
        throw new ClimbRulesRefusal('guide_occurrences_disabled');
      if(!this.options.pendingSourceAssessments&&payload.records.some(r=>r.fields.container?.guideMaps.status==='PENDING'||
        r.fields.climb?.processing?.some(p=>p.sourceAssessment)))throw new ClimbRulesRefusal('pending_source_assessments_disabled');
      if(!this.options.pendingSourceLines&&payload.records.some(r=>r.fields.climb?.processing?.some(p=>p.source)))
        throw new ClimbRulesRefusal('pending_source_lines_disabled');
      if(!this.options.markedCliffPlacement&&payload.records.some(r=>r.unverified?.some(isCliffPlacementMark)||
        r.fields.kind==='CLIFF'&&r.referenceRevision!==undefined))
        throw new ClimbRulesRefusal('marked_cliff_placement_disabled');
      if(!this.options.markedPublicReview&&payload.assembly.publication==='MARKED_PENDING')
        throw new ClimbRulesRefusal('marked_public_review_disabled');
    }
    // Until every reader accepts `record.verification`, a marked reading stays with its producer (unverified-readings.ts).
    if(!this.options.unverifiedReadings&&payload.records.some(r=>r.unverified))throw new ClimbRulesRefusal('unverified_readings_disabled');
    // Until every reader accepts a GUIDE_SKETCH parking estimate, a drawn parking stays with its producer (sketch-parkings.ts).
    if(!this.options.sketchParkings&&payload.operation==='UPSERT'&&payload.records.some(r=>r.referenceRevision===undefined&&
      r.fields.kind==='PARKING'&&r.fields.spatial.precision==='SKETCH'))throw new ClimbRulesRefusal('sketch_parkings_disabled');
    // Until every reader accepts GUIDE_DRAWING media, a guide's drawn topo stays with its producer (guide-drawings.ts).
    if(!this.options.guideDrawings&&payload.operation==='UPSERT'&&payload.records.some(r=>r.referenceRevision===undefined&&
      r.fields.media.some(m=>m.kind==='GUIDE_DRAWING')))throw new ClimbRulesRefusal('guide_drawings_disabled');
    if(!this.options.documentaryPhotos&&payload.operation==='UPSERT'&&payload.records.some(r=>r.fields.media.some(m=>m.documentaryPhoto)))
      throw new ClimbRulesRefusal('documentary_photos_disabled');
    // Until every reader accepts rockIds (2.10.0), the rocks a walk reaches stay with its producer (approach-rocks-gate.ts).
    if(!this.options.approachRocks&&payload.operation==='UPSERT'&&payload.records.some(r=>r.fields.rockIds?.length))
      throw new ClimbRulesRefusal('approach_rocks_disabled');
    // Until every reader accepts approachPassages, a guide's technical passages stay with its producer (approach-passages-gate.ts).
    if(!this.options.approachPassages&&payload.operation==='UPSERT'&&payload.records.some(r=>r.fields.approachPassages?.length))
      throw new ClimbRulesRefusal('approach_passages_disabled');
    validateCurrentClimbDelivery(payload);
    // Network proof checks must not hold the shared climbing write lock. The
    // immutable receipt and revision are checked again after acquiring it.
    const proof=await this.proof.verify(payload);
    const evidence=await this.approaches.verify(payload);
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
      const complete=await this.store.acceptClimb(client,payload,payload.releaseContextIds.filter(id=>!shared.includes(id)));
      const through=String((await client.query('SELECT coalesce(max(sequence),0)::text value FROM climbing.changes')).rows[0].value);
      const climb=payload.records.find(r=>r.id===payload.climbId)!;
      const receipt=RockSuiteClimbReceiptSchema.parse({schemaVersion:1,contract:'rocksuite.climb-receipt.v1',id:randomUUID(),
        idempotencyKey:payload.idempotencyKey,payloadSha256:hash,climbId:payload.climbId,revisionId:payload.revisionId,revision:payload.revision,
        operation:payload.operation,complete,
        receivedAt:new Date().toISOString(),through});
      await client.query(`INSERT INTO climbing.climb_deliveries(id,idempotency_key,source_id,climb_id,revision,revision_id,payload_sha256,payload,proof,receipt)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[receipt.id,payload.idempotencyKey,payload.sourceId,payload.climbId,payload.revision,payload.revisionId,
        hash,JSON.stringify(payload),JSON.stringify(proof),JSON.stringify(receipt)]);
      await client.query(`INSERT INTO climbing.climb_heads(source_id,climb_id,revision,revision_id,operation,context_ids)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(source_id,climb_id) DO UPDATE SET
        revision=excluded.revision,revision_id=excluded.revision_id,operation=excluded.operation,context_ids=excluded.context_ids`,
        [payload.sourceId,payload.climbId,payload.revision,payload.revisionId,payload.operation,nextContext]);
      await this.approaches.markReferenced(client,evidence,receipt.id);
      await client.query('DELETE FROM climbing.delivery_page_sets WHERE id=$1',[payload.idempotencyKey]);
      await client.query('COMMIT');return receipt;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
}
