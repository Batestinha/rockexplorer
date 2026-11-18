import type {Pool,PoolClient} from 'pg';
import type {ApproachEvidenceV2} from '../../../dist/climbing/approach-evidence.js';
import type {ApproachNetworkBinding} from '../../../dist/climbing/approach-pathfinding.js';
import {ApproachNetworkUnavailable,type ApproachEvidenceRecorder} from './approach-network-client.js';

/** Unreferenced proofs are kept this long: a complete climb can wait weeks (topo cleanup) before delivery. */
export const APPROACH_EVIDENCE_RETENTION_DAYS=30;
export type ApproachEvidenceRow={proofSha256:string;sourceId:string;request:ApproachEvidenceV2['request'];
  coverage:'INSIDE'|'OUTSIDE'|null;graphSha256:string|null;trace:NonNullable<ApproachEvidenceV2['trace']>|null;
  route:NonNullable<ApproachEvidenceV2['route']>|null;authoredSections:ApproachEvidenceV2['authoredSections'];
  network:{binding:ApproachNetworkBinding;shardIds:string[]}|null;issuedAt:string};

/** The owner's ledger of the approach evidence it issued (migration 024). Shards are recorded by their pinned
 * identity, not copied: verification fetches the immutable bytes again and checks their digests. */
export class ApproachEvidenceLedger implements ApproachEvidenceRecorder{
  constructor(private readonly pool:Pick<Pool,'connect'|'query'>){}
  async record(proof:ApproachEvidenceV2){
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');
      await client.query(`DELETE FROM climbing.approach_evidence_receipts WHERE proof_sha256 IN (SELECT proof_sha256
        FROM climbing.approach_evidence_receipts WHERE referenced_by IS NULL AND issued_at<now()-make_interval(days=>$1::int)
        ORDER BY issued_at LIMIT 8)`,[APPROACH_EVIDENCE_RETENTION_DAYS]);
      await client.query(`INSERT INTO climbing.approach_evidence_receipts(proof_sha256,source_id,request,coverage,graph_sha256,trace,route,
        authored_sections,network,issued_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(proof_sha256) DO NOTHING`,
        [proof.proofSha256,proof.sourceId,JSON.stringify(proof.request),proof.coverage??null,proof.graphSha256??null,
          proof.trace?JSON.stringify(proof.trace):null,proof.route?JSON.stringify(proof.route):null,JSON.stringify(proof.authoredSections),
          proof.network?JSON.stringify({binding:proof.network.binding,shardIds:proof.network.shards.map(s=>s.shardId)}):null,
          proof.issuedAt,proof.expiresAt]);
      await client.query('COMMIT');
    }catch{await client.query('ROLLBACK').catch(()=>undefined);throw new ApproachNetworkUnavailable('approach_evidence_ledger_unavailable',503);}
    finally{client.release();}
  }
  async find(shas:readonly string[]):Promise<Map<string,ApproachEvidenceRow>>{
    if(!shas.length)return new Map();
    const rows=(await this.pool.query(`SELECT proof_sha256,source_id,request,coverage,graph_sha256,trace,route,authored_sections,network,issued_at
      FROM climbing.approach_evidence_receipts WHERE proof_sha256=ANY($1::text[])`,[[...new Set(shas)]])).rows;
    return new Map(rows.map(r=>[r.proof_sha256 as string,{proofSha256:r.proof_sha256,sourceId:r.source_id,request:r.request,coverage:r.coverage,
      graphSha256:r.graph_sha256,trace:r.trace,route:r.route,authoredSections:r.authored_sections,network:r.network,
      issuedAt:new Date(r.issued_at).toISOString()} satisfies ApproachEvidenceRow]));
  }
  /** Proofs an accepted delivery relied on are retained as its evidence, in the delivery's own transaction. */
  static async markReferenced(client:Pick<PoolClient,'query'>,shas:readonly string[],deliveryId:string){
    if(shas.length)await client.query(`UPDATE climbing.approach_evidence_receipts SET referenced_by=$2
      WHERE proof_sha256=ANY($1::text[]) AND referenced_by IS NULL`,[[...new Set(shas)],deliveryId]);
  }
}
