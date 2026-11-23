import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {canonicalJson} from '../../../dist/map/canonical-json.js';
import {compareGuideTrace,compareGuideTraceWithGaps} from '../../../dist/climbing/guide-access.js';
import {guideComparisonEvidence} from '../../../dist/climbing/approach-evidence.js';
import type {ApproachCoordinate,ApproachSection,ApproachNetworkShard} from '../../../dist/climbing/approach-network.js';
import type {RockSuiteClimbDelivery} from '../../../dist/climbing/climb-delivery.js';
import type {TraceComparison} from '../../../dist/climbing/model.js';
import {SourceLedgerConflict} from './source-ledger.js';
import {ApproachEvidenceLedger,type ApproachEvidenceRow} from './approach-ledger.js';
import {ApproachNetworkUnavailable,type ImportApproachNetwork} from './approach-network-client.js';

export const APPROACH_VERIFICATION_REFUSAL='approach_valhalla_verification_required';
export type ApproachVerificationReason='receipt_unknown'|'receipt_source_mismatch'|'graph_mismatch'|'outside_coverage'|
  'stretch_mismatch'|'chain_broken'|'geometry_mismatch'|'route_mismatch';
const sha=(value:unknown)=>createHash('sha256').update(canonicalJson(value)).digest('hex');
const same=(a:unknown,b:unknown)=>canonicalJson(a)===canonicalJson(b);
type Free=Extract<ApproachSection,{mode:'FREE'}>;

/** What a comparison determines: geometry, modes, network steps and trail bindings. Producer-chosen ids and the
 * copied path metadata of FREE runs are not part of the comparison; their classification is. */
function shape(section:ApproachSection){
  if(section.mode==='FOLLOW')return {mode:'FOLLOW',coordinates:section.coordinates,network:section.network,radiusMetres:section.radiusMetres,
    anchors:section.anchors,steps:section.steps,connectors:section.connectors.map(c=>c.coordinates)};
  return {mode:'FREE',coordinates:section.coordinates,classification:section.path?.classification??null,
    trail:section.traversal&&section.path?{segmentId:section.path.segmentId,revision:section.path.revision,traversal:section.traversal}:null};
}
const joined=(sections:readonly ApproachSection[])=>sections.flatMap((s,i)=>s.coordinates.slice(i?1:0));

/** Intake check of every delivered PATH_SEGMENT against the owner's own ledger of issued Valhalla evidence.
 * The producer's statement alone is not verification: the owner finds the proof it issued, checks its source,
 * coverage, pinned graph and stretch, and reproduces the comparison result before accepting the geometry. */
/** r2111 (e7 2026-11-22): the delivered supporting records the owner already holds unchanged (same key, revision and
 * contribution). A climb's envelope carries its walks at full content every time (walks have no reference form). */
export type UnchangedSupport=(payload:RockSuiteClimbDelivery)=>Promise<ReadonlySet<string>>;
export class ApproachLedgerVerification{
  constructor(private readonly ledger:Pick<ApproachEvidenceLedger,'find'>,
    private readonly network?:Pick<ImportApproachNetwork,'manifest'|'shard'>|undefined,
    private readonly unchanged?:UnchangedSupport|undefined){}
  /** Returns the proofs the accepted delivery relies on. */
  async verify(payload:RockSuiteClimbDelivery):Promise<string[]>{
    if(payload.operation!=='UPSERT')return [];
    const segments=payload.records.filter(r=>r.referenceRevision===undefined&&r.fields.kind==='PATH_SEGMENT');
    const proofs=[...new Set(segments.flatMap(s=>(s.fields.traceComparisons??[]).map(c=>c.proofSha256)))];
    if(!segments.length)return [];
    // r2111 (e7 2026-11-22, Arribas Direitas 2d6ab6a3): a walk at the owner's currently accepted revision with an identical
    // contribution was verified when it was accepted. Re-verifying it under a later rule refused whole climbs whose
    // walk had not changed. Only new revisions and changed walks are verified; nothing new is accepted unverified.
    const skip=this.unchanged?await this.unchanged(payload):new Set<string>();
    const rows=await this.ledger.find(proofs);
    for(const segment of segments)if(!skip.has(segment.id))await this.segment(payload,segment.id,segment.fields,rows);
    return proofs;
  }
  async markReferenced(client:Pick<PoolClient,'query'>,proofs:readonly string[],deliveryId:string){
    await ApproachEvidenceLedger.markReferenced(client,proofs,deliveryId);
  }
  private refuse(payload:RockSuiteClimbDelivery,recordId:string,chunkId:string|undefined,reason:ApproachVerificationReason):never{
    throw new SourceLedgerConflict(APPROACH_VERIFICATION_REFUSAL,409,{sourceSystem:'ROCKINGEST',sourceId:payload.sourceId,
      idempotencyKey:payload.idempotencyKey,recordId,...(chunkId?{chunkId}:{}),reason});
  }
  private receipt(payload:RockSuiteClimbDelivery,recordId:string,c:TraceComparison,rows:ReadonlyMap<string,ApproachEvidenceRow>){
    const row=rows.get(c.proofSha256);
    if(!row)return this.refuse(payload,recordId,c.chunkId,'receipt_unknown');
    if(row.sourceId!==payload.sourceId)this.refuse(payload,recordId,c.chunkId,'receipt_source_mismatch');
    if(row.coverage!=='INSIDE')this.refuse(payload,recordId,c.chunkId,'outside_coverage');
    if(!row.graphSha256||row.graphSha256!==c.graphSha256)this.refuse(payload,recordId,c.chunkId,'graph_mismatch');
    return row;
  }
  private async segment(payload:RockSuiteClimbDelivery,id:string,fields:RockSuiteClimbDelivery['records'][number]['fields'],
    rows:ReadonlyMap<string,ApproachEvidenceRow>){
    const list=[...fields.traceComparisons??[]].sort((a,b)=>a.first-b.first),sections=fields.pathSections??[],line=fields.line?.coordinates??[];
    if(!list.length)this.refuse(payload,id,undefined,'receipt_unknown');
    if(list[0]!.mode==='ROUTE'){
      const c=list[0]!,row=this.receipt(payload,id,c,rows),route=row.request.route;
      if(!route||!row.route||row.route.status==='OUTSIDE_COVERAGE'||row.route.status!==c.outcome)this.refuse(payload,id,c.chunkId,'route_mismatch');
      if(sha([route.from,route.to])!==c.traceSha256)this.refuse(payload,id,c.chunkId,'stretch_mismatch');
      const expected=row.route.status==='ROUTED'?row.route.coordinates:[route.from,route.to];
      // Rules 7: a stubbed route is exactly its ledger split, [from stub] + Valhalla's path + [to stub].
      const stubs=row.route.status==='ROUTED'?row.route.stubs:undefined,lead=stubs&&stubs.from>0?1:0,tail=stubs&&stubs.to>0?1:0;
      const parts=[...(lead?[expected.slice(0,2)]:[]),expected.slice(lead,expected.length-tail),...(tail?[expected.slice(-2)]:[])];
      if(!same(line,expected)||sections.length!==parts.length||parts.some((part,i)=>!same(sections[i]!.coordinates,part)))
        this.refuse(payload,id,c.chunkId,'geometry_mismatch');
      return;
    }
    const expected:ApproachSection[]=[];let previous:ApproachCoordinate|undefined;
    for(const c of list){
      const row=this.receipt(payload,id,c,rows),trace=row.request.trace;
      if(!trace||!row.trace||row.trace.status==='OUTSIDE_COVERAGE'||sha(trace)!==c.traceSha256||trace.length!==c.last-c.first+1)
        this.refuse(payload,id,c.chunkId,'stretch_mismatch');
      if(previous&&!same(previous,trace![0]))this.refuse(payload,id,c.chunkId,'chain_broken');
      previous=trace!.at(-1);
      // The source stretch exactly as the guide states it, before any alignment.
      const original:Free={mode:'FREE',coordinates:trace!,backing:'ROCKDEV',path:{schemaVersion:1,segmentId:c.chunkId!,revision:1,
        classification:'UNVERIFIED',sources:[{sourceId:payload.sourceId,edition:'ledger',kind:'GUIDEBOOK',permission:'UNKNOWN',recordedAt:row.issuedAt}],
        evidence:{method:'UNKNOWN',notes:'',photoIds:[]},attributes:{},derivedFrom:[]}};
      // Reproduce the comparison: GUIDEBOOK must be the rule's own answer (no unique match), not a choice.
      const network=row.network?await this.shards(row.network):null;
      // Rules 7 (2.11.0): gaps between network pieces are re-routed, and the stated gaps must be the rule's own.
      const evidence=guideComparisonEvidence({network,authoredSections:row.authoredSections,trace:row.trace!});
      const rules7=(payload.assembly?.rulesVersion??0)>=7,detailed=rules7?compareGuideTraceWithGaps(trace!,evidence,original,key=>key):undefined;
      const result=detailed?detailed.sections:compareGuideTrace(trace!,evidence,original,key=>key);
      if((result.length===1&&result[0]===original?'GUIDEBOOK':'ALIGNED')!==c.outcome)this.refuse(payload,id,c.chunkId,'geometry_mismatch');
      // Gaps are written only when there are any; before rules 7 none may be stated.
      if(detailed?canonicalJson(detailed.gaps)!==canonicalJson(c.gaps??[]):c.gaps!==undefined)this.refuse(payload,id,c.chunkId,'geometry_mismatch');
      expected.push(...result);
    }
    if(!same(sections.map(shape),expected.map(shape))||!same(line,joined(expected)))this.refuse(payload,id,list[0]!.chunkId,'geometry_mismatch');
  }
  /** The pinned shards a proof selected, fetched again by identity and digest. Unavailable is retried, not refused. */
  private async shards(network:NonNullable<ApproachEvidenceRow['network']>){
    if(!this.network)throw new ApproachNetworkUnavailable('approach_network_unavailable',503);
    const manifest=await this.network.manifest(network.binding),shards:ApproachNetworkShard[]=[];
    for(const shardId of network.shardIds)shards.push(await this.network.shard(manifest,shardId));
    return {binding:network.binding,manifest,shards};
  }
}
