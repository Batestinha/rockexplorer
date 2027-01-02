import {ClimbProcessingSchema} from '../../../dist/climbing/climb-details.js';
import {TopoPresentationSchema} from '../../../dist/model.js';
import {TrailUpdateSchema} from '../../../dist/climbing/guide-access.js';
import {joinApproachCoordinates} from '../../../dist/climbing/approach-network.js';
import {mediaForRecord,pendingSourceLine} from '../../../dist/climbing/published-media.js';
import {completePhysicalHierarchy} from '../../../dist/climbing/automatic-hierarchy.js';
import {characteristicReferences} from '../../../dist/climbing/characteristics.js';
import {z} from 'zod';
import {ropedReferences,projectRopedRecord} from '../../../dist/climbing/roped-records.js';
import {createHash,randomUUID} from 'node:crypto';
import {ClimbObsoleteNoticeSchema,ClimbObsoleteReceiptSchema,NOTICE_FUTURE_TOLERANCE_MS,climbSourceContributionKey,type ClimbObsoleteReceipt} from '../../../dist/climbing/obsolete.js';
import {CLIMB_OBSOLETE_ACTOR,ClimbObsoleteRefusal,OBSOLETE_RECORDS_ACTOR,OBSOLETE_RECORDS_DECISION,climbObsoleteMutationId,planObsoleteRecords,
  type ObsoleteRecordsPass} from './obsolete-records.js';
import type {Pool,PoolClient} from 'pg';
import {isClimbSourceContribution,protectedClimbContext,isClimbComplete,type RockSuiteClimbDelivery} from '../../../dist/climbing/climb-delivery.js';
import {fieldVerification,isCliffPlacementMark,pathKey} from '../../../dist/climbing/unverified.js';
import {routeOnBoulderWrite} from '../../../dist/climbing/rock-kind.js';
import {ClimbingRecordSchema,RecordIdSchema,SourceReferenceSchema,assertClimbingGraph,type ClimbingRecord,type Visibility} from '../../../dist/climbing/model.js';
import {servesParkingOnly} from '../../../dist/climbing/shared-parking.js';
import {approachPassagesAllowed,passageClimbScope,passagesWrite} from './approach-passages-gate.js';
import {approachRocksAllowed,approachRockScope,rocksWrite} from './approach-rocks-gate.js';
import {RecordStateSchema,ContributionSchema,assertNoPendingSourceAssessment,contribute,markProducerUpdate,clearProducerMark,releaseProducerMarks,editRecord,observeRecord,problemLifecycle,orderPhotos,confirmRecord,newHumanRecord,newSourceRecord,canonicalValue,CoreConflict,applyDeliveredClaim,markedReviewUpdateIssue,acceptReview,recordsAcceptedWith,reviewReceipt,previewPendingUpdate,
  MergeSchema,ClimbingCommandBatchSchema,mergeRecordStates,replaceRecordReferences,resolveRecordState,type Merge,type Contribution,type Edit,type Observe,type RecordState,type ClimbingCommandBatch} from '../../../dist/climbing/record-state.js';
import {learningSupport} from '../../../dist/climbing/learning.js';
import {ClimbingExplorerIndex,recordViewNameProjection} from '../../../dist/climbing/explorer.js';
import {editorMembership,editorOverlay,editorOutlines,type EditorScope} from '../../../dist/climbing/editor-scope.js';
import {ClimbingEvidenceSchema} from '../../../dist/climbing/evidence.js';
import {ACCESS_REVIEW_ACTOR,ACCESS_REVIEW_OPERATION,confirmedGuideAccess} from './guide-access-review.js';
import {confirmedGuidePlaces,GuideProofs,reviewGuideChanges} from './guide-confirmations.js';
import {canonicalHash} from './canonical-hash.js';
import {traceRevisionLinks} from './trace-revisions.js';
import {assemblySnapshotTag} from './snapshot-tag.js';
import {aliasCollisionIsRace,duplicateContainerSameSource,refuseDelivery} from './duplicate-containers.js';
import {retainedSourceAliases,snapshotRetainedAliasesOn} from './retained-aliases.js';
import {planRecordRepair,type RecordRepairKind} from './record-repairs.js';
import {planArchivedTwins} from './archived-twins.js';
import {unnamedApproachesEnabled} from './unnamed-approaches.js';
import {humanCorrectedPositions} from './corrected-positions.js';
import {ClimbingReplicaSchema,CommunityReplicaV2Schema,type ClimbingReplicaConsumer} from '../../../dist/climbing/replica.js';
import {MediaAttachSchema,MediaSnapshotContentSchema,type MediaSnapshotContent,type MediaSnapshotProof,type MediaAttach,type MediaProof} from '../../../dist/climbing/media.js';
import {FieldEditSchema,fieldPatch,type FieldEdit} from '../../../dist/climbing/fields.js';
import {GroupingPolicySchema,GroupingPreviewRequestSchema,GroupingPreviewSchema,GroupingApplySchema,GroupingReceiptSchema} from '../../../dist/climbing/grouping.js';
import {reconcileAutomaticGrouping,groupingChanges,geographicChanges} from './grouping.js';
import {PostgisGroupingGeometry} from './grouping-geometry.js';
import {applyPlaceCommand} from '../../../dist/climbing/place-command-state.js';
import {DiscoveryOriginsRequestSchema} from '../../../dist/climbing/discovery-provenance.js';
import {isClimbingPlaceKind} from '../../../dist/climbing/place-domain.js';
import {consumeSearchAreas} from '../../../dist/climbing/search-area-consumption.js';
import {recordSearchAreaDiscoveries,reopenFirstFind} from '../../../dist/climbing/search-area-exploration.js';
import {withoutExploration} from './assembler-reader.js';
import {partialPublicationEnabled} from './partial-publication.js';
import {placeCreationRecord} from '../../../dist/climbing/place-command.js';
import {AccessCommandSchema,type AccessCommand} from '../../../dist/climbing/access-command.js';
import {reduceAccessCommand} from '../../../dist/climbing/access-state.js';
import {assertImportedBoundaries} from '../../../dist/climbing/imported-boundaries.js';
import {parentCandidates} from '../../../dist/climbing/parent-candidates.js';
import {sourceReview} from '../../../dist/climbing/source-review.js';
import {sectorOutlines,outlinesMayChange,markOutlinesDirty} from './sector-outlines.js';
import {refreshImportFindings,listImportFindings} from './import-findings.js';
import {ClimbingSharingSchema} from '../../../dist/climbing/sharing.js';
import {planComputedApproaches} from './computed-approaches.js';
import {planApproachDerivations,APPROACH_DERIVATIONS_ACTOR,APPROACH_DERIVATIONS_DECISION,type DerivationPlan} from './approach-derivations.js';
import type {TerrainSampler} from './terrain-sampler.js';
import {planApproachTerminals,detachBrokenExtensions,APPROACH_TERMINAL_ACTOR,APPROACH_TERMINAL_DECISION,type PublishedOutline,type TerminalPlan} from './approach-terminals.js';
import {auditApproachBorders,type BorderAudit} from './approach-border-audit.js';
import {auditUnverifiedReadings,type UnverifiedAudit} from './unverified-audit.js';
import {REPLICA_OUTLINE_SCOPE,outlineScopeKey} from './outline-reconciler.js';
import {CommunityVoteEventV1Schema,ConsensusHistoryEventV1Schema,emptyRatingAuthority,aggregateVotes,type CommunityVoteEventV1} from '../../../dist/climbing/ratings.js';
import {FACILITY_CONTRIBUTION_PREFIX,FACILITY_RULES_VERSION,FacilitySnapshotSchema,facilityContributionKey,publishedFacility,
  type RockSuiteFacilityContribution,type FacilitySnapshot} from '../../../dist/climbing/facility-contribution.js';
import {FACILITY_PROPERTIES,facilityAliases} from '../../../dist/climbing/facility.js';
import {FacilityLedgerConflict,type FacilityAcceptance,type FacilityHead} from './facility-ledger.js';

export type CoreActor={id:string;decisionId:string;scope?:readonly Visibility[];authorizations?:{permission:string;decisionId:string}[]};
export type CoreReceipt={record:ClimbingRecord;sequence:string;replayed:boolean};
export type SourceContribution={id:string;contribution:Contribution;aliases:string[]};
export type SourceSnapshot={client:PoolClient;states:Map<string,RecordState>;aliases:Map<string,string>};
const digest=(value:unknown)=>createHash('sha256').update(canonicalValue(value)).digest('hex');
export class CoreUnavailable extends Error{}
function membershipCall(scope:EditorScope){
  switch(editorMembership(scope)){
    case 'editor_outline_ids':return 'climbing.editor_outline_ids';
    case 'editor_readable_ids':return 'climbing.editor_readable_ids';
    case 'readable_ids':return 'climbing.readable_ids';
  }
}
const visible=(scope:EditorScope)=>`id IN(SELECT id FROM ${membershipCall(scope)}($1::text[]))`;
/** Editor reads re-resolve only a row that holds a pending delivery. The viewer keeps the stored accepted snapshot. */
function withPendingOverlay(record:unknown,reviewState:unknown,scope:EditorScope):ClimbingRecord{
  const parsed=ClimbingRecordSchema.parse(record);
  if(!editorOverlay(scope)||reviewState==null)return parsed;
  const state=RecordStateSchema.parse(reviewState);
  return state.pendingUpdate?previewPendingUpdate(state):parsed;
}
const reviewStateSql=(scope:EditorScope)=>editorOverlay(scope)?`CASE WHEN state ? 'pendingUpdate' THEN state ELSE NULL END`:`NULL::jsonb`;

/** This pool belongs only to the climbing service. Applications never receive
 * its credentials. A write, its aliases, history and acknowledgement commit once. */
/** True when a claim states exactly the held contribution apart from its revision (2.8.9). */
export function sameContribution(held:Contribution,claim:Contribution){
  const parsed=ContributionSchema.safeParse({...claim,revision:held.revision});
  return parsed.success&&canonicalValue(parsed.data)===canonicalValue(held);
}
export class ClimbingStore{
  readonly traceRevisionLinks=traceRevisionLinks;
  private identityThrough:string|undefined;
  private async communityRatingState(client:PoolClient,state:RecordState,additionalIds:readonly string[]=[]):Promise<RecordState>{
    if(!['PROBLEM','ROUTE','PITCH'].includes(state.record.kind))return state;
    const roots=[state.record.id,...additionalIds];
    const events=(await client.query(`SELECT DISTINCT ON(voter_id) event FROM climbing.community_vote_events
      WHERE climb_id=ANY($1::text[]) OR climb_id IN(SELECT alias FROM climbing.aliases WHERE record_id=ANY($1::text[]))
      ORDER BY voter_id,revision DESC,event_id DESC`,[roots])).rows.map(row=>CommunityVoteEventV1Schema.parse(row.event));
    const history=(await client.query(`SELECT event FROM climbing.consensus_history_events WHERE climb_id=ANY($1::text[])
      OR climb_id IN(SELECT alias FROM climbing.aliases WHERE record_id=ANY($1::text[]))`,[roots])).rows;
    const previous=state.ratingAuthority??emptyRatingAuthority();
    const ratingAuthority=aggregateVotes(events,state.record.kind==='PROBLEM'?'FONT':'FRENCH',{
      ...previous,gradeEverEstablished:previous.gradeEverEstablished||history.some(h=>h.event.gradeEverEstablished),
      qualityEverEstablished:previous.qualityEverEstablished||history.some(h=>h.event.qualityEverEstablished)});
    const next={...state,ratingAuthority};return {...next,record:resolveRecordState(next)};
  }
  async consensusHistory(raw:unknown):Promise<CoreReceipt>{
    const event=ConsensusHistoryEventV1Schema.parse(raw);
    return this.mutate({id:'service:rockdb-community',decisionId:event.contract},event.eventId,event,async client=>{
      const state=await this.load(client,event.climbId);
      if(!state||(['PENDING','MARKED_PENDING'].includes(state.record.review??''))||!['PROBLEM','ROUTE','PITCH'].includes(state.record.kind))throw new CoreUnavailable('Climb unavailable');
      const old=(await client.query('SELECT event FROM climbing.consensus_history_events WHERE event_id=$1',[event.eventId])).rows[0];
      if(old&&canonicalValue(old.event)!==canonicalValue(event))throw new CoreConflict('DELIVERY_CONFLICT','Consensus history cannot change');
      if(!old)await client.query('INSERT INTO climbing.consensus_history_events(event_id,climb_id,event) VALUES($1,$2,$3)',[event.eventId,event.climbId,JSON.stringify(event)]);
      const next=await this.communityRatingState(client,state),unchanged=canonicalValue(next.ratingAuthority)===canonicalValue(state.ratingAuthority);
      return {state:unchanged?state:next,operation:'COMMUNITY_VOTE',aliases:[],unchanged};
    });
  }
  async communityVote(raw:unknown):Promise<CoreReceipt>{
    const event=CommunityVoteEventV1Schema.parse(raw),sha=digest(event);
    return this.mutate({id:'service:rockdb-community',decisionId:'rocksuite.community-vote.v1'},event.eventId,event,async client=>{
      const state=await this.load(client,event.climbId);
      if(!state||(['PENDING','MARKED_PENDING'].includes(state.record.review??''))||!['PROBLEM','ROUTE','PITCH'].includes(state.record.kind))throw new CoreUnavailable('Climb unavailable');
      if(event.scale!==(state.record.kind==='PROBLEM'?'FONT':'FRENCH'))throw new CoreConflict('DELIVERY_CONFLICT','Vote scale differs from climb discipline');
      const old=(await client.query(`SELECT payload_sha256 FROM climbing.community_vote_events WHERE
        event_id=$1 OR (climb_id=$2 AND voter_id=$3 AND revision=$4)`,[event.eventId,event.climbId,event.voterId,event.revision])).rows;
      if(old.some(row=>row.payload_sha256!==sha))throw new CoreConflict('DELIVERY_CONFLICT','A vote revision cannot change');
      if(!old.length)await client.query(`INSERT INTO climbing.community_vote_events(event_id,climb_id,voter_id,revision,payload_sha256,event)
        VALUES($1,$2,$3,$4,$5,$6)`,[event.eventId,event.climbId,event.voterId,event.revision,sha,JSON.stringify(event)]);
      const next=await this.communityRatingState(client,state);
      const unchanged=canonicalValue(next.ratingAuthority)===canonicalValue(state.ratingAuthority);
      return {state:unchanged?state:next,operation:'COMMUNITY_VOTE',aliases:[],unchanged};
    });
  }
  private readonly explorerCache=new Map<string,{sequence:string;builtAt:number;settled:boolean;value:Promise<ClimbingExplorerIndex>}>();
  private explorerBuild:Promise<unknown>=Promise.resolve();
  /** How long a snapshot is still served when only service deliveries changed the graph since it was built. A
   * person's edit always shows at once; an import shows within this, instead of every delivery rebuilding the
   * whole snapshot while someone pans the editor map. */
  static readonly SERVICE_STALENESS_MS=120_000;
  /** Audiences someone asked for, latest last: the snapshots worth keeping current between requests. */
  private readonly explorerUse=new Map<string,{visibilities:readonly Visibility[],includeArchived:EditorScope,usedAt:number}>();
  private explorerRefresh:{scope:string;done:Promise<unknown>}|undefined;
  static readonly WARM={scopes:3,quietMs:15_000,idleMs:7*24*3_600_000,busyAgeMs:80_000,busyUseMs:10*60_000} as const;
  /** `progressiveSearchAreas` (CLIMBING_PROGRESSIVE_SEARCH_AREAS): a find inside a search area is recorded and the area
   * stays open, and areas accept searched ground, completion and reopening. Off, the first find closes the area as
   * before and those commands are refused, because readers of an older record model refuse the new details. */
  private readonly options:{progressiveSearchAreas:boolean};
  private readonly originalPhotos:((ids:string[])=>Promise<Map<string,string>>)|undefined;
  private retryPhotoOriginsAt=0;
  /** Every process that writes through a store follows the one switch: the API passes what it read at start, and a
   * process that passes nothing (the delivery of reviewed guide entries builds its own store) reads the same
   * environment setting. Two writers that disagreed would close an area in one and keep it open in the other. */
  constructor(private readonly pool:Pool,options:{progressiveSearchAreas?:boolean;originalPhotos?:(ids:string[])=>Promise<Map<string,string>>}={}){
    this.originalPhotos=options.originalPhotos;
    this.options={progressiveSearchAreas:options.progressiveSearchAreas??partialPublicationEnabled(process.env,'CLIMBING_PROGRESSIVE_SEARCH_AREAS')};
  }
  /** Progressive exploration's historical migration: search areas that only a first find closed are opened again,
   * the closure kept inside the record. Busted, archived and completed areas are not touched. A reopened area no
   * longer matches, so running this again changes nothing. */
  async reopenFirstFindSearchAreas(limit=200){
    if(!this.options.progressiveSearchAreas)throw new CoreConflict('DELIVERY_CONFLICT','Progressive exploration is not switched on');
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='60s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const closed=`state#>>'{record,kind}'='SEARCH_AREA' AND state#>>'{record,stage}'='DEVELOPMENT_STARTED' AND state#>>'{record,searchArea,consumption,outcome}'='SUCCEEDED'`;
      const ids=(await client.query<{id:string}>(`SELECT id FROM climbing.records WHERE ${closed} ORDER BY id COLLATE "C" LIMIT $1`,[limit])).rows.map(row=>row.id);
      const reopened:string[]=[];
      for(const id of ids){
        const state=await this.load(client,id);if(!state||state.record.id!==id)continue;
        const next=reopenFirstFind(state,'progressive-reopen:'+id,new Date().toISOString());if(!next)continue;
        ClimbingRecordSchema.parse(next.record);
        await client.query('UPDATE climbing.records SET revision=$2,state=$3,updated_at=clock_timestamp() WHERE id=$1',[id,next.record.revision,JSON.stringify(next)]);
        await client.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
          VALUES($1,$2,'EDIT','service:climbing:progressive-exploration','progressive-reopen',$3,$4)`,[id,next.record.revision,randomUUID(),JSON.stringify(next)]);
        reopened.push(id);
      }
      const remaining=Number((await client.query<{n:string}>(`SELECT count(*) n FROM climbing.records WHERE ${closed}`)).rows[0]!.n);
      await client.query('COMMIT');return {reopened,remaining};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  async updateTrailSections(raw:unknown){
    const request=TrailUpdateSchema.parse(raw),client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const state=await this.load(client,request.recordId),r=state?.record;
      if(!state||!r||r.stage==='ARCHIVED'||r.revision!==request.expectedRevision){
        await client.query('COMMIT');return {status:'STALE',revision:r?.revision??0};
      }
      if(r.kind!=='PATH_SEGMENT'||!r.sources.length||!r.pathSections?.length)throw new CoreConflict('DELIVERY_CONFLICT','A sourced path binding is required');
      const old=r.pathSections.flatMap(s=>s.mode==='FREE'?[s]:s.connectors).flatMap(s=>s.path?[s.path]:[]);
      const pinned=new Map(old.map(p=>[p.segmentId,p.revision]));
      const covered=new Set<string>();
      const isBound=(p:typeof old[number])=>{
        const prior=pinned.get(p.segmentId);
        if(prior!==undefined&&p.revision>=prior)covered.add(p.segmentId);
        for(const ancestor of p.derivedFrom)if((pinned.get(ancestor.segmentId)??Infinity)<=ancestor.revision)covered.add(ancestor.segmentId);
        return prior!==undefined&&p.revision>=prior||p.derivedFrom.some(a=>(pinned.get(a.segmentId)??Infinity)<=a.revision);
      };
      const mapped=(sections:typeof request.sections)=>sections.filter(s=>s.mode==='FOLLOW').map(s=>[s.network,s.steps]);
      if(canonicalValue(mapped(r.pathSections))!==canonicalValue(mapped(request.sections)))
        throw new CoreConflict('DELIVERY_CONFLICT','A native edit must preserve every mapped traversal');
      const before=r.pathSections.flatMap(s=>s.mode==='FREE'?[s]:s.connectors);
      for(const s of request.sections){
        for(const f of s.mode==='FREE'?[s]:s.connectors){
          if(f.path?!isBound(f.path):!before.some(previous=>canonicalValue(previous)===canonicalValue(f)))
            throw new CoreConflict('DELIVERY_CONFLICT','A trail edit must use its retained physical section');
          if(f.path&&pinned.get(f.path.segmentId)===f.path.revision&&!before.some(previous=>
            canonicalValue(previous.path)===canonicalValue(f.path)&&canonicalValue(previous.coordinates)===canonicalValue(f.coordinates)))
            throw new CoreConflict('DELIVERY_CONFLICT','A physical geometry change needs a new section revision');
        }
      }
      if([...pinned.keys()].some(id=>!covered.has(id)))throw new CoreConflict('DELIVERY_CONFLICT','A native edit must resolve every physical section');
      if(canonicalValue(r.pathSections)!==canonicalValue(request.sections)){
        const patch={pathSections:request.sections,line:{type:'LineString' as const,coordinates:joinApproachCoordinates(request.sections.map(s=>s.coordinates))}};
        const next=editRecord(state,{mutationId:request.mutationId,expectedRevision:r.revision,patch,reset:[]});
        const {states}=await this.sourceSnapshot(client);
        await this.persistGraph(client,{id:'service:rockdev-trails',decisionId:'rocksuite.physical-trail'},request.mutationId,states,new Map([[r.id,next]]),new Map(),'EDIT');
        await client.query('COMMIT');return {status:'APPLIED',revision:next.record.revision};
      }
      await client.query('COMMIT');return {status:'APPLIED',revision:r.revision};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  /** Specialist-owned discovery lineage only. This capability cannot change a place or approve a source fact. */
  async discoveryOrigins(raw:unknown){
    const request=DiscoveryOriginsRequestSchema.parse(raw),client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='15s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const state=await this.load(client,request.placeId);if(!state||!isClimbingPlaceKind(state.record.kind))throw new CoreUnavailable('Climbing place unavailable');
      const placeId=state.record.id;
      const origins=[...state.record.discoveryOrigins??[]];let added=0;
      for(const origin of request.origins){
        if(origin.sourceOwner!=='ROCKDEV'||origin.leadKind!=='OPPORTUNITY'||origin.target!==state.record.kind)
          throw new CoreConflict('DELIVERY_CONFLICT','Opportunity provenance must match its resulting climbing place');
        const existing=origins.find(value=>value.sourceOwner===origin.sourceOwner&&value.leadKind===origin.leadKind&&value.leadId===origin.leadId);
        if(existing){if(canonicalValue(existing)!==canonicalValue(origin))throw new CoreConflict('DELIVERY_CONFLICT','Discovery provenance is immutable');continue;}
        origins.push(origin);added++;
      }
      if(added){
        const next={...state,record:{...state.record,discoveryOrigins:origins,revision:state.record.revision+1},corrections:{...state.corrections,discoveryOrigins:origins}};
        ClimbingRecordSchema.parse(next.record);
        await client.query('UPDATE climbing.records SET revision=$2,state=$3,updated_at=clock_timestamp() WHERE id=$1',[placeId,next.record.revision,JSON.stringify(next)]);
        await client.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
          VALUES($1,$2,'EDIT','service:rockdev:discovery','discovery-provenance',$3,$4)`,[placeId,next.record.revision,randomUUID(),JSON.stringify(next)]);
        state.record=next.record;
      }
      await client.query('COMMIT');return {placeId,revision:state.record.revision,added};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  async sharing(id:string,visibilities:readonly Visibility[]){
    RecordIdSchema.parse(id);
    const row=(await this.pool.query(`SELECT id,revision,state#>>'{record,stage}' stage,climbing.record_audiences(id) audiences
      FROM climbing.records WHERE id=coalesce((SELECT record_id FROM climbing.aliases WHERE alias=$2),$2)
      AND ${visible(true)}`,[visibilities,id])).rows[0];
    if(!row)throw new CoreUnavailable('Record unavailable');
    return ClimbingSharingSchema.parse({...row,revision:Number(row.revision)});
  }
  async parentCandidates(visibilities:readonly Visibility[],raw:unknown){
    const index=await this.explorer(visibilities),geometry=new PostgisGroupingGeometry(this.pool);
    return parentCandidates(index,raw,(records,point)=>geometry.parentMeasurements(records,point));
  }
  async sourceReview(id:string,visibilities:readonly Visibility[]){
    const evidence=await this.evidence(id,visibilities,true);
    const row=(await this.pool.query(`SELECT state FROM climbing.records WHERE id=$2 AND ${visible(true)}`,[visibilities,evidence.id])).rows[0];
    if(!row)throw new CoreUnavailable('Source review unavailable');
    const state=RecordStateSchema.parse(row.state);
    if(state.record.revision!==evidence.revision)throw new CoreConflict('REVISION_CONFLICT','Source evidence changed; refresh the record');
    return sourceReview({...state,record:(await this.readProjection([state.record],visibilities,true))[0]!},evidence,visibilities);
  }
  /** Points people gave the records of one source, for that source's producer.
   * The time is the first change of the run of revisions that share the current
   * corrected point, so a later unrelated edit does not look like a move. */
  /** When each record's current corrected point was given, by record and revision: it can only change when the record
   * does, so the change history (about 15 ms per record) is read once per revision, not on every producer call. */
  private readonly correctionTimes=new Map<string,string>();
  async correctedPositions(sourceId:string){
    const rows=(await this.pool.query(`SELECT r.id,r.revision::text revision,r.state,r.updated_at FROM climbing.records r
      WHERE r.state#>'{record,sources}' @> $1::jsonb AND r.state#>'{corrections,spatial,point}' IS NOT NULL
        AND r.state#>>'{record,stage}'<>'ARCHIVED' ORDER BY r.id LIMIT 50001`,[JSON.stringify([{sourceId}])])).rows;
    if(rows.length>50000)throw Error('Corrected positions exceed their record bound');
    const key=(row:{id:string;revision:string})=>row.id+'@'+row.revision;
    const missing=rows.filter(row=>!this.correctionTimes.has(key(row)));
    if(missing.length){
      // The time is the first change of the run of revisions that share the current corrected point, so a later
      // unrelated edit does not look like a move.
      const times=(await this.pool.query(`SELECT r.id,r.revision::text revision,coalesce((SELECT min(c.created_at) FROM climbing.changes c WHERE c.record_id=r.id
          AND c.revision>coalesce((SELECT max(p.revision) FROM climbing.changes p WHERE p.record_id=r.id
            AND p.state#>'{corrections,spatial,point}' IS DISTINCT FROM r.state#>'{corrections,spatial,point}'),0)),r.updated_at) corrected_at
        FROM climbing.records r WHERE r.id=ANY($1::text[])`,[missing.map(row=>row.id)])).rows;
      for(const row of times){
        while(this.correctionTimes.size>=20_000)this.correctionTimes.delete(this.correctionTimes.keys().next().value!);
        this.correctionTimes.set(key(row),new Date(row.corrected_at).toISOString());
      }
    }
    return humanCorrectedPositions(sourceId,rows.map(row=>({state:RecordStateSchema.parse(row.state),
      correctedAt:this.correctionTimes.get(key(row))??new Date(row.updated_at).toISOString()})));
  }
  async groupingPolicy(db:Pick<PoolClient,'query'>=this.pool){
    const row=(await db.query('SELECT policy FROM climbing.grouping_policy_revisions ORDER BY revision DESC LIMIT 1')).rows[0];
    if(!row)throw new CoreUnavailable('Grouping policy unavailable');return GroupingPolicySchema.parse(row.policy);
  }
  private groupingIdentity(seed:string){return (kind:string,parts:readonly string[])=>{const h=digest(['grouping',seed,kind,...parts]);
    return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;};}
  private groupingSeed(stateSha256:string,distances:unknown){return digest(['grouping-policy',stateSha256,distances]);}
  private editorEdit(actor:CoreActor,before:RecordState,edit:Edit){
    if(before.record.searchArea?.consumption&&edit.patch.stage&&edit.patch.stage!=='ARCHIVED')throw new CoreConflict('DELIVERY_CONFLICT','A consumed search area cannot be reopened by a stage edit');
    const next=editRecord(before,edit);
    if(edit.patch.stage&&!Object.hasOwn(edit.patch,'establishment')&&['BOULDER'].includes(next.record.kind)&&edit.patch.stage==='DEVELOPMENT_ADVANCED'){
      const observed=applyPlaceCommand(next,{operation:'STAGE',id:next.record.id,expectedRevision:next.record.revision,
        stage:edit.patch.stage,observedAt:null},{mutationId:edit.mutationId,actorId:actor.id,recordedAt:Date.now(),
        evidenceId:'field:'+digest([edit.mutationId,next.record.id]),records:new Map()});
      return {...observed,record:{...observed.record,revision:next.record.revision}};
    }
    return next;
  }
  private humanState(actor:CoreActor,mutationId:string,record:ClimbingRecord){
    const state=newHumanRecord(record);
    if(['BOULDER'].includes(record.kind)&&record.stage==='DEVELOPMENT_ADVANCED'&&!record.establishment.length){
      const observed=applyPlaceCommand(state,{operation:'STAGE',id:record.id,expectedRevision:1,stage:record.stage,observedAt:null},
        {mutationId,actorId:actor.id,recordedAt:Date.now(),evidenceId:'field:'+digest([mutationId,record.id]),records:new Map()});
      return {...observed,record:{...observed.record,revision:1}};
    }
    return state;
  }
  async previewGrouping(actor:CoreActor,raw:unknown){
    const request=GroupingPreviewRequestSchema.parse(raw),client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const policy=await this.groupingPolicy(client);
      if(policy.revision!==request.expectedRevision)throw new CoreConflict('REVISION_CONFLICT','Grouping policy changed');
      const current=await this.loadGraph(client),stateSha256=digest([...current.values()]);
      const changed=await reconcileAutomaticGrouping(current,request.distances,new PostgisGroupingGeometry(client),
        this.groupingIdentity(this.groupingSeed(stateSha256,request.distances)));
      await this.authorizeWrite(client,actor,[...changed.values()].map(s=>s.record),new Set([...changed.keys()].filter(id=>!current.has(id))));
      assertClimbingGraph([...new Map([...current,...changed]).values()].map(s=>s.record));
      const result=GroupingPreviewSchema.parse({schemaVersion:1,...request,stateSha256,changes:groupingChanges(current,changed)});
      await client.query('ROLLBACK');return result;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  async applyGrouping(actor:CoreActor,raw:unknown){
    const request=GroupingApplySchema.parse(raw),sha=digest({operation:'GROUPING_POLICY',...request}),client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const previous=(await client.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,request.mutationId])).rows[0];
      if(previous){if(previous.request_sha256!==sha)throw new CoreConflict('DELIVERY_CONFLICT','The mutation identity already describes another request');
        const receipt=GroupingReceiptSchema.parse(previous.response);await client.query('COMMIT');return receipt;}
      const before=await this.groupingPolicy(client),current=await this.loadGraph(client);
      if(before.revision!==request.expectedRevision||digest([...current.values()])!==request.stateSha256)
        throw new CoreConflict('REVISION_CONFLICT','Places or grouping policy changed; preview again');
      const policy=GroupingPolicySchema.parse({...before,revision:before.revision+1,distances:request.distances,updatedAt:new Date().toISOString(),updatedBy:actor.id});
      await client.query('INSERT INTO climbing.grouping_policy_revisions(revision,policy,actor,mutation_id) VALUES($1,$2,$3,$4)',
        [policy.revision,JSON.stringify(policy),actor.id,request.mutationId]);
      const changed=new Map<string,RecordState>();
      await this.persistGraph(client,actor,request.mutationId,current,changed,new Map(),'GROUPING_POLICY',this.groupingSeed(request.stateSha256,request.distances));
      const response=GroupingReceiptSchema.parse({schemaVersion:1,mutationId:request.mutationId,policy,changes:groupingChanges(current,changed)});
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,authorization_decisions) VALUES($1,$2,$3,$4,$5)',
        [actor.id,request.mutationId,sha,JSON.stringify(response),JSON.stringify(actor.authorizations??[])]);
      await client.query('COMMIT');return response;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  async record(id:string,visibilities:readonly Visibility[],includeArchived=false,purpose:'DISPLAY'|'AUTHORIZATION'='DISPLAY'):Promise<ClimbingRecord>{
    RecordIdSchema.parse(id);
    const row=(await this.pool.query(`SELECT state->'record' record, ${reviewStateSql(includeArchived)} review_state FROM climbing.records WHERE id=
      coalesce((SELECT record_id FROM climbing.aliases WHERE alias=$2),$2) AND ${visible(includeArchived)}`,[visibilities,id])).rows[0];
    if(!row)throw new CoreUnavailable('Record unavailable');return (await this.readProjection([withPendingOverlay(row.record,row.review_state,includeArchived)],visibilities,includeArchived,this.pool,purpose==='DISPLAY'))[0]!;
  }
  async page(visibilities:readonly Visibility[],after='',limit=250,includeArchived=false){
    if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('Invalid page limit');
    const rows=(await this.pool.query(`SELECT state->'record' record, ${reviewStateSql(includeArchived)} review_state FROM climbing.records
      WHERE ${visible(includeArchived)} AND id COLLATE "C">$2 COLLATE "C" ORDER BY id COLLATE "C" LIMIT $3`,[visibilities,after,limit+1])).rows;
    const records=rows.slice(0,limit).map(row=>withPendingOverlay(row.record,row.review_state,includeArchived));
    return {records:await this.readProjection(records,visibilities,includeArchived),next:rows.length>limit?records.at(-1)!.id:null};
  }
  private async readProjection(records:ClimbingRecord[],visibilities:readonly Visibility[],includeArchived:EditorScope=false,db:Pick<PoolClient,'query'>=this.pool,drawOutlines=true){
    const references=[...new Set(records.flatMap(record=>[...ropedReferences(record),...characteristicReferences(record),...record.sectorIds,...record.media.flatMap(media=>[
      ...media.problemIds,...media.presentation?.routes.map(route=>route.problemId)??[],...media.publication?.expectedClimbIds??[]])]))];
    const referenced=(await db.query<{id:string;pending_work:unknown;unverified_name:boolean;unverified_grade:boolean}>(`SELECT r.id,
      r.state#>'{record,climb,processing}' pending_work,
      coalesce(r.state#>'{record,verification,unverified}' @> '[{"field":"name"}]'::jsonb,false) unverified_name,
      coalesce(r.state#>'{record,verification,unverified}' @> '[{"field":"grade"}]'::jsonb,false) unverified_grade
      FROM ${membershipCall(includeArchived)}($1::text[]) readable JOIN climbing.records r ON r.id=readable.id
      WHERE r.id=ANY($2::text[])`,[visibilities,references])).rows;
    const readable=new Set(referenced.map(row=>row.id)),work=new Map(referenced.map(row=>[row.id,row]));
    const processing=new Map(referenced.flatMap(row=>{if(!row.pending_work)return [];
      const parsed=ClimbProcessingSchema.array().safeParse(row.pending_work);
      return parsed.success?[[row.id,{climb:{processing:parsed.data}}] as const]:[];}));
    const outlined=drawOutlines?await sectorOutlines(db,records,visibilities,editorOutlines(includeArchived),this.pool):records;
    return outlined.map(record=>{
      const media=record.media.filter(media=>media.status!=='ARCHIVED'&&(!media.visibility||visibilities.includes(media.visibility))&&media.problemIds.every(id=>readable.has(id))&&
        (media.presentation?.routes.every(route=>readable.has(route.problemId))??true)&&
        (media.kind!=='TOPO'||!pendingSourceLine(record,media)&&
          [...media.problemIds,...media.presentation?.routes.map(route=>route.problemId)??[],...media.publication?.expectedClimbIds??[]]
            .every(id=>!pendingSourceLine(processing.get(id),media))))
        .map(media=>media.presentation?{...media,presentation:TopoPresentationSchema.parse({...media.presentation,routes:media.presentation.routes.map(route=>{
          const marks=work.get(route.problemId),own=route.problemId===record.id;
          return {...route,...(marks?.unverified_name||own&&fieldVerification(record,'name')?{name:null}:{}),
            ...(marks?.unverified_grade||own&&fieldVerification(record,'grade')?{grade:null}:{})};
        })})}:media),ids=new Set(media.map(m=>m.id));
      return {...projectRopedRecord(record,readable),sectorIds:record.sectorIds.filter(id=>readable.has(id)),media,
        ...(record.presentation?{presentation:{...record.presentation,mediaOrder:record.presentation.mediaOrder.filter(id=>ids.has(id))}}:{})};
    });
  }

  /** Counts, paths, aliases, media and access all come from one authorized
   * snapshot. Application-side pagination cannot race a visibility change. */
  async explorer(visibilities:readonly Visibility[],includeArchived:EditorScope=false):Promise<ClimbingExplorerIndex>{
    // Authorization still runs for every request. Reuse only an identical audience/archive projection at the exact
    // committed owner epoch, and share concurrent builds so opening several widgets cannot multiply it. A request
    // waiting for a shared build holds no connection: only the build does, so a burst cannot drain the pool.
    const sequence=(await this.pool.query('SELECT coalesce(max(sequence),0)::text sequence FROM climbing.changes')).rows[0].sequence as string;
    const scope=JSON.stringify([[...new Set(visibilities)].sort(),includeArchived]);
    this.explorerUse.delete(scope);this.explorerUse.set(scope,{visibilities:[...visibilities],includeArchived,usedAt:Date.now()});
    if(this.retryPhotoOriginsAt&&Date.now()>=this.retryPhotoOriginsAt){
      this.retryPhotoOriginsAt=0;this.explorerCache.clear();
    }
    let cached=this.explorerCache.get(scope);
    // A newer epoch waits for the existing build before checking visibility
    // and human changes again. Replacing a pending entry used to leave several
    // full snapshots building at once while deliveries advanced the epoch.
    if(cached&&!cached.settled&&cached.sequence!==sequence){
      try{await cached.value;}catch(error){if(this.explorerCache.get(scope)===cached)this.explorerCache.delete(scope);throw error;}
      return this.explorer(visibilities,includeArchived);
    }
    if(cached&&cached.sequence!==sequence&&cached.settled&&Date.now()-cached.builtAt<ClimbingStore.SERVICE_STALENESS_MS&&
      !(await this.pool.query(`SELECT EXISTS(SELECT 1 FROM climbing.changes WHERE sequence>$1::bigint AND sequence<=$2::bigint
        AND (actor NOT LIKE 'service:%' OR actor='service:rockdb-community' OR state ? 'routeHistory'
          OR (actor='service:rockingest' AND operation='EDIT' AND EXISTS(
            SELECT FROM climbing.mutations m WHERE m.actor=changes.actor AND m.mutation_id=changes.mutation_id
            AND m.request#>>'{p,plan,subject}'='segmentTopo'))
          OR state#>'{record,spatial,evidenceIds}' ?| ARRAY['rockingest:cartography:v1','rockingest:walk:v1','rockingest:parking:v1'])) human`,[cached.sequence,sequence])).rows[0].human)
      return cached.value;
    // The background is already reading this audience's newer snapshot: check again with it instead of building another.
    if(cached?.sequence!==sequence&&this.explorerRefresh?.scope===scope){
      await this.explorerRefresh.done;return this.explorer(visibilities,includeArchived);
    }
    if(cached?.sequence!==sequence){
      // Audience scopes stay separate, but only one snapshot is built at a
      // time across them. A failed build releases the queue for the next scope.
      const build=this.explorerBuild.then(()=>this.buildExplorer(visibilities,includeArchived));
      this.explorerBuild=build.then(()=>undefined,()=>undefined);
      const entry:{sequence:string;builtAt:number;settled:boolean;value:Promise<ClimbingExplorerIndex>}=
        {sequence,builtAt:Date.now(),settled:false,value:build.then(result=>{
          entry.sequence=result.sequence;entry.settled=true;return result.value;
        })};
      cached=entry;this.explorerCache.set(scope,cached);
    }
    try{return await cached.value;}catch(error){if(this.explorerCache.get(scope)===cached)this.explorerCache.delete(scope);throw error;}
  }
  /**
   * Brings one recently used snapshot up to date before anybody asks for it, so a reader does not wait the several
   * seconds a build takes. The snapshot being served stays in place until its successor is complete, and what a request
   * may be served is still decided in `explorer`. Runs once changes have been quiet for a moment; during a long import,
   * only for an audience in use, before its snapshot passes SERVICE_STALENESS_MS. Returns whether it built one.
   */
  async refreshExplorer(prepare?:(index:ClimbingExplorerIndex)=>Promise<unknown>):Promise<boolean>{
    if(this.explorerRefresh)return false;
    const warm=ClimbingStore.WARM,now=Date.now();
    for(const [scope,use] of this.explorerUse)if(now-use.usedAt>warm.idleMs)this.explorerUse.delete(scope);
    if(!this.explorerUse.size)return false;
    const head=(await this.pool.query(`SELECT sequence::text sequence,(extract(epoch FROM clock_timestamp()-created_at)*1000)::float8 quiet_ms
      FROM climbing.changes ORDER BY climbing.changes.sequence DESC LIMIT 1`)).rows[0] as {sequence:string;quiet_ms:number}|undefined;
    if(!head||this.explorerRefresh)return false;
    const due=[...this.explorerUse].reverse().slice(0,warm.scopes).find(([scope,use])=>{
      const cached=this.explorerCache.get(scope);
      if(!cached?.settled||cached.sequence===head.sequence)return false;
      return head.quiet_ms>=warm.quietMs||now-cached.builtAt>=warm.busyAgeMs&&now-use.usedAt<=warm.busyUseMs;
    });
    if(!due)return false;
    const [scope,use]=due,previous=this.explorerCache.get(scope),builtAt=Date.now();
    const build=this.explorerBuild.then(()=>this.buildExplorer(use.visibilities,use.includeArchived));
    this.explorerBuild=build.then(()=>undefined,()=>undefined);
    const stored=build.then(async result=>{
      await prepare?.(result.value).catch(()=>undefined);
      // A request that could not use the previous snapshot may have replaced it meanwhile.
      if(this.explorerCache.get(scope)===previous)
        this.explorerCache.set(scope,{sequence:result.sequence,builtAt,settled:true,value:Promise.resolve(result.value)});
    });
    const refresh={scope,done:stored.catch(()=>undefined).finally(()=>{if(this.explorerRefresh===refresh)this.explorerRefresh=undefined;})};
    this.explorerRefresh=refresh;
    await stored;return true;
  }
  /** One authorized snapshot, read at the epoch its own transaction sees. */
  private async buildExplorer(visibilities:readonly Visibility[],includeArchived:EditorScope){
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query("SET LOCAL statement_timeout='15s'");
      const sequence=(await client.query('SELECT coalesce(max(sequence),0)::text sequence FROM climbing.changes')).rows[0].sequence as string;
      const result=await this.explorerSnapshot(client,visibilities,includeArchived,sequence);
      await client.query('COMMIT');return {sequence,value:result};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  private async explorerSnapshot(client:PoolClient,visibilities:readonly Visibility[],includeArchived:EditorScope,sequence:string){
      const bound=(await client.query(`SELECT count(*)::int count,coalesce(sum(pg_column_size(state)),0)::text bytes
        FROM climbing.records WHERE ${visible(includeArchived)}`,[visibilities])).rows[0];
      if(bound.count>50000||Number(bound.bytes)>64*1024*1024)throw Error('Climbing explorer exceeds its bound');
      // Approval and service synchronization do not author a record. Retain
      // actual editor history, including explicit markers from the immutable
      // pre-cutover exports. A scalar lookup uses the export's unique identity
      // instead of scanning unrelated retained fact payloads for each snapshot.
      const rows=(await client.query(`SELECT state->'record' record,state ?| ARRAY['reviewHold','pendingUpdate','pendingCompletion','pendingCorrections','routeHistory'] segment_blocked,state->'regionalParking' regional_parking,state->'mapPresentations' map_presentations,state->'artworkPurposes' artwork_purposes,state->'administrative' administrative,state->'noticeCitations' notice_citations,state->'routeHistory' route_history,state->'documentaryPhotos' documentary_photos, ${reviewStateSql(includeArchived)} review_state,updated_at,
        coalesce((state->>'createdByHuman')::boolean,false) created_by_human,
        jsonb_path_query_array(state,'$.contributions[*].fields.sources[*]')||jsonb_path_query_array(state,'$.priorEditions[*].fields.sources[*]') source_references,
        (EXISTS(SELECT 1 FROM climbing.changes c JOIN climbing.changes previous
          ON previous.record_id=c.record_id AND previous.revision=c.revision-1
          WHERE c.record_id=r.id
          AND c.actor~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND c.operation IN('EDIT','OBSERVE','MEDIA','MERGE')
          AND (c.state->'corrections' IS DISTINCT FROM previous.state->'corrections'
            OR c.operation='MERGE' AND c.state->'contributions' IS DISTINCT FROM previous.state->'contributions'))
         OR coalesce((SELECT legacy.payload#>'{data,provenance,humanEdited}'='true'::jsonb FROM climbing.imported_records legacy
           WHERE legacy.origin='rockdb' AND legacy.legacy_id='nodes:'||r.id AND legacy.record_id=r.id
           ),false)
         OR EXISTS(SELECT 1 FROM climbing.imported_records legacy
           WHERE legacy.origin='rockdev' AND legacy.legacy_id IN('containers:'||r.id,'boulders:'||r.id)
             AND legacy.record_id=r.id AND legacy.payload#>>'{data,last_human_editor_id}' IS NOT NULL)) human_edited
        FROM climbing.records r
        WHERE ${visible(includeArchived)} ORDER BY id COLLATE "C"`,[visibilities])).rows;
      const projected=await this.readProjection(rows.map(row=>withPendingOverlay(row.record,row.review_state,includeArchived)),visibilities,includeArchived,client);
      const aliases=(await client.query(`SELECT alias,record_id FROM climbing.aliases WHERE record_id IN
        (SELECT id FROM ${membershipCall(includeArchived)}($1::text[])) ORDER BY alias COLLATE "C" LIMIT 250001`,[visibilities])).rows;
      if(aliases.length>250000)throw Error('Climbing explorer aliases exceed their bound');
      // An eviction must change the snapshot token even when its last readable
      // record has disappeared. This is an opaque owner epoch, not a count.
      // Standalone photos and drawing backgrounds both need a positive upload receipt.
      // Older guide imports also used the ORIGINAL role, including photos without a drawing.
      // If the provider is unavailable, retry before trusting any native photo.
      const ids=projected.flatMap(r=>r.media.flatMap(m=>m.provider==='ROCKDEV'&&m.status==='READY'&&
        m.kind==='PHOTO'?[m.id]:[]));
      const originals=ids.length&&this.originalPhotos?await this.originalPhotos(ids).catch(()=>{
        this.retryPhotoOriginsAt=Date.now()+60_000;
        console.warn(JSON.stringify({event:'climbing-photo-origin-unavailable'}));
        return new Map<string,string>();
      }):new Map<string,string>();
      // Scoped exports have different page boundaries even at the same change
      // sequence. A collection must restart if it crosses this deployment.
      const revision=canonicalHash({sequence,originalPhotos:[...originals],visibilities:[...visibilities].sort(),includeArchived,
        exportScope:'standalone-paths-v1',
        panels:'signed-gallery-v7',projection:'source-attribution-v1',access:'getting-there-v1',browse:'owner-geometry-v2',administrative:'scoped-v1',names:recordViewNameProjection()});
      // The service's immutable AMEND and its matching owner change are the
      // receipt. Never promote provider or client-supplied presentation JSON.
      const holders=projected.filter(r=>['BOULDER','CLIFF'].includes(r.kind)&&
        r.media.some(m=>m.publication?.preparationEvidenceId===null||m.id.startsWith('guide-frame:'))).map(r=>r.id);
      const panels=new Map<string,unknown[]>();
      if(holders.length){
        const decisions=await client.query(`WITH recent AS (
          SELECT changes.* FROM unnest($1::text[]) ids(id) CROSS JOIN LATERAL
          (SELECT record_id,revision,mutation_id,decision_id,actor,operation FROM climbing.changes
           WHERE record_id=ids.id ORDER BY revision DESC LIMIT 128) changes
        ) SELECT DISTINCT ON(c.record_id,m.request#>>'{p,edits,0,field}',coalesce(m.request#>>'{p,edits,0,value,legacyId}',m.request#>>'{p,edits,0,value,sheetId}'))
          c.record_id,c.revision,m.request#>'{p,edits,0,value}' decision,
          EXISTS(SELECT 1 FROM climbing.records r WHERE r.id=c.record_id AND
            jsonb_array_length(coalesce(r.state#>'{corrections,presentation,mediaOrder}','[]'::jsonb))>0) ordered
          FROM recent c CROSS JOIN LATERAL (
            SELECT request,request_sha256 FROM climbing.mutations
            WHERE actor=c.actor AND mutation_id=c.mutation_id LIMIT 1
          ) m
          WHERE c.actor='service:rockingest' AND c.operation='EDIT'
          AND m.request#>>'{grant,id}'=c.decision_id AND m.request#>>'{grant,manifest}'=m.request_sha256
          AND m.request#>>'{grant,operation}'='AMEND' AND m.request#>>'{grant,kind}'='SERVICE'
          AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
          AND m.request#>>'{p,plan,actions,0,recordId}'=c.record_id
          AND (m.request#>>'{p,plan,subject}',m.request#>>'{p,edits,0,field}') IN
            (('topoRevision','topoPanel'),('geography','guideGallery'))
          ORDER BY c.record_id,m.request#>>'{p,edits,0,field}',coalesce(m.request#>>'{p,edits,0,value,legacyId}',m.request#>>'{p,edits,0,value,sheetId}'),c.revision DESC`,[holders]);
        // A later descriptive amendment need not retire an approved exposure.
        // Prove the entire interval, including corrections and source state.
        // Missing history, a different actor or any other edit fails closed.
        const heads=new Map(projected.map(r=>[r.id,r.revision]));
        const pins=decisions.rows.flatMap(({decision:d})=>d?.direct&&Array.isArray(d.frames?.[0]?.lines)?
          d.frames[0].lines.flatMap(({climbId:id,revision:pinned}:{climbId:string;revision:number})=>{
            const head=heads.get(id);
            return head&&Number.isSafeInteger(pinned)&&head>pinned&&head-pinned<=32?[{id,pinned,head}]:[];
          }):[]);
        const continued=pins.length?(await client.query(`WITH pins AS (
          SELECT DISTINCT * FROM jsonb_to_recordset($1::jsonb) AS p(id text,pinned int,head int)
        )
        SELECT p.id,p.pinned,p.head FROM pins p
        JOIN climbing.changes c ON c.record_id=p.id AND c.revision>p.pinned AND c.revision<=p.head
        JOIN climbing.changes prev ON prev.record_id=p.id AND prev.revision=c.revision-1
        JOIN climbing.mutations m ON (m.actor,m.mutation_id)=(c.actor,c.mutation_id)
        WHERE c.actor='service:rockingest' AND c.operation='EDIT'
          AND m.request#>>'{grant,id}'=c.decision_id AND m.request#>>'{grant,manifest}'=m.request_sha256
          AND m.request#>>'{grant,operation}'='AMEND' AND m.request#>>'{grant,kind}'='SERVICE'
          AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
          AND m.request#>>'{p,plan,actions,0,recordId}'=p.id
          AND (m.request#>>'{p,plan,subject}',m.request#>>'{p,edits,0,field}') IN
            (('climbing','description'),('placeAccess','locationHint'))
          AND NOT c.state ?| ARRAY['reviewHold','pendingUpdate','pendingCompletion','pendingCorrections']
          AND CASE WHEN m.request#>>'{p,edits,0,field}'='description' THEN
            (c.state #- '{record,revision}' #- '{record,description}' #- '{corrections,description}') =
            (prev.state #- '{record,revision}' #- '{record,description}' #- '{corrections,description}')
          ELSE
            -- The first location hint materializes the complete climb as a
            -- correction. Require exact identity with the effective facts.
            c.state#>'{corrections,climb}'=c.state#>'{record,climb}'
            AND (prev.state#>'{corrections,climb}' IS NULL OR
              prev.state#>'{corrections,climb}'=prev.state#>'{record,climb}')
            AND (c.state #- '{record,revision}' #- '{record,climb,locationHint}' #- '{corrections,climb}') =
              (prev.state #- '{record,revision}' #- '{record,climb,locationHint}' #- '{corrections,climb}')
          END
        GROUP BY p.id,p.pinned,p.head HAVING count(DISTINCT c.revision)=p.head-p.pinned`,[JSON.stringify(pins)])).rows:[];
        for(const row of decisions.rows.sort((a,b)=>b.revision-a.revision)){
          const d=row.decision;
          panels.set(row.record_id,[...panels.get(row.record_id)??[],d?.direct?{...d,continued,
            ordered:row.ordered}:d]);
        }
      }
      // The newest signed decision shadows earlier versions even on drift.
      // Keep the journal scoped to the cliffs in this authorized snapshot.
      const segments=new Map<string,import('../../../dist/climbing/segment-topo.js').SegmentDecision[]>();
      const cliffs=projected.filter(r=>r.kind==='CLIFF').map(r=>r.id);
      if(cliffs.length){
        const blocked=new Set(rows.filter(r=>r.segment_blocked).map(r=>r.record.id));
        const decisions=await client.query(`SELECT DISTINCT ON (c.record_id,f->>'source') c.record_id,f->>'source' photo,
 c.mutation_id version,m.request#>>'{p,original}' original,m.request#>>'{p,sourceId}' source_id,
 m.request#>>'{p,plan,sectorId}' sector_id,m.request#>>'{p,guide}' guide,
 m.request#>'{p,edits,0,value,sources}' sources,m.request#>>'{p,edits,0,value,capture}' capture,f frame
 FROM climbing.changes c JOIN climbing.mutations m USING(actor,mutation_id)
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN m.request#>>'{p,plan,subject}'='segmentTopo'
 THEN m.request#>'{p,edits,0,value,frames}' END) f
 WHERE c.record_id=ANY($1::text[]) AND c.operation='EDIT' AND c.actor='service:rockingest'
 AND m.request#>>'{grant,id}'=c.decision_id AND m.request#>>'{grant,manifest}'=m.request_sha256
 AND m.request#>>'{grant,kind}'='SERVICE' AND m.request#>>'{grant,operation}'='AMEND'
 AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1'
 AND m.request#>>'{p,request}'=c.mutation_id::text AND m.request#>>'{p,plan,actions,0,recordId}'=c.record_id
 AND m.request#>>'{p,edits,0,field}'='segmentTopo'
 ORDER BY c.record_id,f->>'source',c.revision DESC`,[cliffs]);
        for(const row of decisions.rows){
          const {frame,version,original,guide,capture,sources,record_id:id,sector_id:sectorId,source_id:sourceId}=row;
          const decision:import('../../../dist/climbing/segment-topo.js').SegmentDecision={
            frame,version,original,guide,capture,sources,sectorId,sourceId};
          if(blocked.has(id)||blocked.has(sectorId)||decision.frame.routes.some(r=>blocked.has(r.id))||
            decision.frame.segments.some(s=>s.bindings.some(b=>b.pitch&&blocked.has(b.pitch.id))))continue;
          segments.set(id,[...segments.get(id)??[],decision]);
        }
      }
      // A frame is never proof of a trace. Resolve only exact, committed
      // owner mutations. UUID lookups keep older views independent of log age.
      const ownerTraces=new Map<string,unknown[]>();
      const versions=[...new Set(projected.flatMap(r=>r.media.flatMap(m=>
        m.id==='guide-frame:'+m.sha256&&m.versionId&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(m.versionId)?[m.versionId]:[])))];
      if(versions.length){
        // A corrected background has its own frame. Keep older editions as
        // fallbacks, but present the newest valid owner decision first.
        const traces=await client.query(`SELECT mutation_id,request,request_sha256 FROM climbing.mutations
          WHERE actor='service:rockexplorer:guide-trace' AND mutation_id=ANY($1::uuid[])
          AND request->>'operation'='PUBLISH_OWNER_TRACE'
          ORDER BY created_at DESC,mutation_id DESC`,[versions]);
        const approved=traces.rows.filter(row=>{
          const {trace,inspection,receipt}=row.request.edition;
          if(trace.version!==row.mutation_id||inspection.decision!=='approve'||inspection.original!==trace.original||
            inspection.clean!==trace.clean||trace.clean!==receipt.sha256||trace.render!==inspection.render||
            canonicalHash(row.request)!==row.request_sha256)return false;
          return true;
        });
        const links=await traceRevisionLinks(client,projected,approved.map(row=>row.request.edition.trace));
        for(const row of approved){
          const {trace,receipt}=row.request.edition;
          for(const id of row.request.parents)
            ownerTraces.set(id,[...ownerTraces.get(id)??[],{...trace,backgroundId:receipt.assetId,revisionLinks:links.get(trace.version)}]);
        }
      }
      return new ClimbingExplorerIndex(projected.map((record,i)=>({record,regionalParking:rows[i]!.regional_parking??undefined,mapPresentations:rows[i]!.map_presentations??undefined,artworkPurposes:rows[i]!.artwork_purposes??undefined,noticeCitations:rows[i]!.notice_citations??undefined,administrative:rows[i]!.administrative??undefined,documentaryPhotos:rows[i]!.documentary_photos??undefined,routeHistory:rows[i]!.route_history??undefined,segments:segments.get(record.id)??[],topoPanels:panels.get(record.id)??[],ownerTraces:ownerTraces.get(record.id)??[],updatedAt:new Date(rows[i]!.updated_at).toISOString(),
        createdByHuman:rows[i]!.created_by_human,humanEdited:rows[i]!.human_edited,
        // Withdrawal stops a claim from supplying facts; it does not erase a
        // retained record's guidebook origin or the editor's contribution.
        sourceReferences:[...record.sources,...z.array(SourceReferenceSchema).parse(rows[i]!.source_references)]})),
        new Map(aliases.map(row=>[row.alias as string,row.record_id as string])),revision,originals);
  }
  async evidence(id:string,visibilities:readonly Visibility[],includeArchived=false){
    RecordIdSchema.parse(id);const client=await this.pool.connect();
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='15s'");
      // A gallery requests evidence per climb. Walk only this record's structural
      // dependencies, using the owner's current audiences. Empty audience queries
      // retain their original semantics (metadata only, no source facts).
      const readable=includeArchived||!visibilities.length?visible(includeArchived):
        'climbing.record_audiences(id) && $1::text[]';
      const row=(await client.query(`SELECT id,revision,state FROM climbing.records WHERE id=
        coalesce((SELECT record_id FROM climbing.aliases WHERE alias=$2),$2) AND ${readable}`,[visibilities,id])).rows[0];
      if(!row)throw new CoreUnavailable('Record unavailable');
      const state=RecordStateSchema.parse(row.state),contributions=state.contributions.filter(c=>!c.withdrawn),
        ids=[...new Set(contributions.flatMap(c=>c.claimIds))].filter(id=>z.string().uuid().safeParse(id).success);
      const sources=[...new Map(state.record.sources.filter(source=>z.string().uuid().safeParse(source.sourceId).success)
        .map(source=>[JSON.stringify([source.sourceId,source.subjectId]),source])).values()];
      // Match both a retained claim and its source subject. A producer may use
      // the same revision UUID as another producer without gaining its evidence.
      const rows=ids.length&&sources.length?(await client.query(`SELECT facts.source_system,facts.source_id,facts.sequence::text,facts.received_at,facts.fact
 FROM jsonb_to_recordset($3::jsonb) AS source("sourceId" uuid,"subjectId" text)
 CROSS JOIN (VALUES ('ROCKDEV'),('CLIMBING_INGEST')) AS system(source_system)
 CROSS JOIN LATERAL (
   SELECT revision.* FROM climbing.source_revisions revision
   WHERE revision.source_system=system.source_system AND revision.source_id=source."sourceId"
     AND revision.source_subject_id=source."subjectId" AND revision.revision_id=ANY($1::uuid[])
     AND revision.fact->>'visibility'=ANY($2::text[]) AND revision.fact->>'operation'='upsert'
   OFFSET 0
 ) facts
 JOIN climbing.source_heads head ON head.source_system=facts.source_system AND head.source_id=facts.source_id
   AND head.observation_id=facts.observation_id AND head.revision_id=facts.revision_id
 ORDER BY facts.sequence LIMIT 5001`,[ids,visibilities,JSON.stringify(sources)])).rows:[];
      if(rows.length>5000)throw Error('Climbing evidence exceeds its bound');
      const retained=rows.filter(row=>{
        const key=(row.source_system==='ROCKDEV'?'rockdev':'climbing_ingest')+':'+row.source_id+':'+row.fact.sourceSubjectId;
        const keys=new Set([key,...['parking','segment','approach'].map(role=>'source_access:'+canonicalHash([key,row.fact.observationId,role]))]);
        return contributions.some(c=>keys.has(c.key)&&c.claimIds.includes(row.fact.revisionId));
      });
      const result=ClimbingEvidenceSchema.parse({id:row.id,revision:Number(row.revision),facts:retained.map(row=>({sourceSystem:row.source_system,
        sourceId:row.source_id,sequence:row.sequence,receivedAt:new Date(row.received_at).toISOString(),fact:row.fact}))});
      if(Buffer.byteLength(JSON.stringify(result))>30*1024*1024)throw Error('Climbing evidence exceeds its bound');
      await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  async changes(visibilities:readonly Visibility[],after:string,limit=250){
    if(!/^\d{1,19}$/u.test(after)||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('Invalid change cursor');
    const rows=(await this.pool.query(`SELECT change.sequence::text,change.record_id,current.revision,current.state,
      current.id IN(SELECT id FROM climbing.readable_ids($3::text[])) current_readable
      FROM climbing.changes change JOIN climbing.records current ON current.id=change.record_id
      WHERE change.sequence>$1::bigint ORDER BY change.sequence LIMIT $2`,[after,limit,visibilities])).rows;
    // This feed refreshes caches from current authorized projections. Historical
    // revisions can contain a subsequently private photo or topo and must never
    // be replayed as public content. Immutable history stays in the owner store.
    // Withdrawal events carry only an identity the audience previously saw.
    const ids=rows.map(row=>row.record_id as string);
    const previousVisible=new Set((await this.pool.query(`SELECT DISTINCT record_id FROM climbing.changes
      WHERE record_id=ANY($1::text[]) AND sequence<=$2::bigint AND read_audiences && $3::text[]`,
      [ids,rows.at(-1)?.sequence??after,visibilities])).rows.map(row=>row.record_id as string));
    const changes=rows.flatMap((row):{sequence:string;id:string;revision:number;record:ClimbingRecord|null;learning:ReturnType<typeof learningSupport>|null}[]=>{
      const state=RecordStateSchema.parse(row.state),record=state.record;
      return row.current_readable&&record.stage!=='ARCHIVED'
        ?[{sequence:row.sequence as string,id:record.id,revision:record.revision,record,learning:learningSupport(record)}]
        :previousVisible.has(record.id)?[{sequence:row.sequence as string,id:record.id,revision:record.revision,record:null,learning:null}]:[];
    });
    const projected=await this.readProjection(changes.flatMap(change=>change.record?[change.record]:[]),visibilities);
    let index=0;for(const change of changes)if(change.record)change.record=projected[index++]!;
    return {changes,next:rows.at(-1)?.sequence??after,hasMore:rows.length===limit};
  }
  async replica(consumer:ClimbingReplicaConsumer,after:string,limit=100,version:1|2=1){
    if(!/^\d{1,19}$/u.test(after)||!Number.isSafeInteger(limit)||limit<1||limit>250)throw Error('Invalid replica cursor');
    const client=await this.pool.connect(),scopes:Visibility[]=['PUBLIC','MEMBERS','PRIVATE'];
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='15s'");
      // Qualify the bigint column: the unqualified output name is text and
      // would sort 100 before 11, permanently skipping records at page edges.
      // Replicas consume current projections, not historical revisions. One
      // current event per identity makes a rebuild proportional to the records
      // it must restore; later edits still acquire a sequence above its cursor.
      const events=(await client.query(`SELECT change.sequence::text,change.record_id FROM climbing.changes change
        JOIN climbing.records current ON current.id=change.record_id AND current.revision=change.revision
        WHERE change.sequence>$1::bigint ORDER BY change.sequence LIMIT $2`,[after,limit])).rows;
      const ids=[...new Set(events.map(event=>event.record_id as string))];
      const bound=(await client.query('SELECT coalesce(sum(pg_column_size(state)),0)::text bytes FROM climbing.records WHERE id=ANY($1::text[])',[ids])).rows[0];
      if(Number(bound.bytes)>24*1024*1024)throw Error('Replica page exceeds its bound');
      const rows=(await client.query(`SELECT id,state->'record' record, CASE WHEN state ? 'pendingUpdate' THEN state ELSE NULL END review_state,id IN(SELECT id FROM climbing.readable_ids($2::text[])) available,
        (SELECT min(c.created_at) FROM climbing.changes c WHERE c.record_id=r.id) created_at,
        (SELECT jsonb_build_object('sequence',c.sequence::text,'actor',c.actor,'decisionId',c.decision_id,
          'mutationId',c.mutation_id,'occurredAt',c.created_at) FROM climbing.changes c
          WHERE c.record_id=r.id AND c.revision=r.revision ORDER BY c.sequence DESC LIMIT 1) provenance
        FROM climbing.records r WHERE id=ANY($1::text[]) ORDER BY id COLLATE "C"`,[ids,scopes])).rows;
      const aliases=(await client.query('SELECT alias,record_id FROM climbing.aliases WHERE record_id=ANY($1::text[]) ORDER BY alias COLLATE "C" LIMIT 250001',[ids])).rows;
      if(aliases.length>250000)throw Error('Replica aliases exceed their bound');
      const byId=new Map<string,string[]>();for(const row of aliases){
        const values=byId.get(row.record_id)??[];values.push(row.alias);byId.set(row.record_id,values);
      }
      const records=rows.map(row=>consumer==='rockdev-cache'?withPendingOverlay(row.record,row.review_state,true):ClimbingRecordSchema.parse(row.record));
      const projected=consumer==='rockdev-cache'?await sectorOutlines(client,records,scopes,false,this.pool):records;
      const entries=rows.map((row,i)=>{
        const record=projected[i]!,common={id:record.id,revision:record.revision,available:Boolean(row.available),aliases:byId.get(record.id)??[]};
        return consumer==='rockdev-cache'?{...common,record,...(row.created_at?{createdAt:new Date(row.created_at).toISOString()}:{}),...(row.provenance?{provenance:row.provenance}:{})}:{...common,kind:record.kind,visibility:record.visibility,stage:record.stage,grade:record.grade,
          ...(version===2?{quality:record.characteristics.find(c=>c.key==='QUALITY')?.value??null,sources:record.sources}:{})};
      });
      const body={consumer,through:events.at(-1)?.sequence??after,hasMore:events.length===limit,entries};
      const result=version===2?CommunityReplicaV2Schema.parse({...body,schemaVersion:2}):ClimbingReplicaSchema.parse(body);
      if(Buffer.byteLength(JSON.stringify(result))>30*1024*1024)throw Error('Replica page exceeds its bound');
      await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  async create(actor:CoreActor,mutationId:string,record:ClimbingRecord,aliases:string[]=[]){
    return this.mutate(actor,mutationId,{operation:'CREATE',record,aliases},async client=>{
      const parsed=ClimbingRecordSchema.parse(record);
      if(await this.load(client,parsed.id))throw new CoreConflict('DELIVERY_CONFLICT','The identity already exists');
      return {state:this.humanState(actor,mutationId,parsed),operation:'CREATE',aliases};
    });
  }
  async contribution(actor:CoreActor,mutationId:string,id:string,contribution:Contribution,aliases:string[]=[]){
    assertNoPendingSourceAssessment(contribution.fields);
    return this.mutate(actor,mutationId,{operation:'CONTRIBUTE',id,contribution,aliases},async client=>{
      const current=await this.load(client,id);
      return {state:current?contribute(current,contribution):newSourceRecord(id,contribution),
        operation:current?'CONTRIBUTE':'CREATE',aliases,unchanged:current?.contributions.some(c=>canonicalValue(c)===canonicalValue(contribution))??false};
    });
  }
  /** Called only inside the owner's source-ledger transaction, holding the
   * climbing write lock. Parents, children and generated access components are
   * checked as one graph, so producer array order cannot create half a tree. */
  async sourceSnapshot(client:PoolClient):Promise<SourceSnapshot>{
    const states=await this.loadGraph(client);
    const aliasRows=(await client.query('SELECT alias,record_id FROM climbing.aliases LIMIT 250001')).rows;
    if(aliasRows.length>250000)throw Error('Source aliases exceed their transaction bound');
    const aliases=new Map<string,string>(aliasRows.map(row=>[row.alias,row.record_id]));
    return {client,states,aliases};
  }
  /** Producer identity lookup. Values are accepted records, never input facts. */
  async importSummary(sourceId:string|null){
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const rows=(await client.query(`SELECT DISTINCT r.id,r.state FROM climbing.climb_heads h JOIN climbing.records r ON r.id=h.climb_id
        WHERE h.operation='UPSERT' AND r.state#>>'{record,stage}'<>'ARCHIVED' AND ($1::uuid IS NULL OR h.source_id=$1) LIMIT 100001`,[sourceId])).rows;
      if(rows.length>100000)throw Error('Climb inventory exceeds its bound');
      const graph=new Map([...(await this.loadGraph(client))].map(([id,state])=>[id,state.record]));
      const complete=rows.filter(r=>{const record=graph.get(r.id)!;return isClimbComplete({...record,media:mediaForRecord(record,graph)});}).length;
      const through=String((await client.query('SELECT coalesce(max(sequence),0)::text value FROM climbing.changes')).rows[0].value);
      await client.query('COMMIT');
      return {contract:'rocksuite.import-summary.v1' as const,sourceId,imported:rows.length,complete,incomplete:rows.length-complete,through};
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  async assemblySnapshot(sourceId:string){
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const {result}=await this.buildAssemblySnapshot(client,sourceId);
      await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  /** Submit receipts, oldest first. The cursor is the last row, so two receipts at one timestamp are both returned. */
  async reviewReceipts(query:{after?:string;afterRecord?:string;afterRevision?:number;limit?:number}){
    const after=query.after,afterRecord=query.afterRecord,afterRevision=query.afterRevision;
    const named=[after,afterRecord,afterRevision].filter(value=>value!==undefined).length;
    if(named!==0&&named!==3)throw Error('A receipt cursor names the time, the record and the revision');
    const limit=Math.min(50,Math.max(1,query.limit??50));
    const rows=(await this.pool.query(`SELECT record_id,revision::text revision,request_id,actor_id,contribution_key,fields,created_at
      FROM climbing.review_receipts
      WHERE ($1::timestamptz IS NULL) OR (created_at,record_id,revision)>($1::timestamptz,$2::text,$3::bigint)
      ORDER BY created_at,record_id,revision LIMIT $4`,[after??null,afterRecord??null,afterRevision??null,limit])).rows;
    return rows.map(row=>({recordId:String(row.record_id),revision:Number(row.revision),requestId:String(row.request_id),
      actorId:String(row.actor_id),contributionKey:String(row.contribution_key),
      fields:row.fields as {field:string;delivered:unknown;accepted:unknown;changed:boolean}[],
      createdAt:new Date(row.created_at as string|Date).toISOString()}));
  }
  /** The snapshot's tag (snapshot-tag.ts): a few indexed reads, no graph load. Inside a transaction it describes that snapshot. */
  async assemblySnapshotTag(sourceId:string,client?:PoolClient):Promise<string>{
    const db=client??this.pool;
    const sequence=(await db.query('SELECT coalesce(max(sequence),0)::text sequence FROM climbing.changes')).rows[0].sequence as string;
    const alias=(await db.query("SELECT count(*)::text count,coalesce(max(created_at),'epoch'::timestamptz)::text newest FROM climbing.aliases")).rows[0];
    const heads=(await db.query('SELECT climb_id,revision,revision_id,operation,context_ids FROM climbing.climb_heads WHERE source_id=$1',[sourceId])).rows;
    return assemblySnapshotTag({sourceId,changeSequence:sequence,aliasCount:alias.count,aliasNewest:alias.newest,heads});
  }
  /** The body and its tag from one REPEATABLE READ snapshot, with the phase times (ms) for the request log. */
  async assemblySnapshotTagged(sourceId:string){
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const tag=await this.assemblySnapshotTag(sourceId,client);
      const {result,timings}=await this.buildAssemblySnapshot(client,sourceId);
      await client.query('COMMIT');return {tag,value:result,timings};
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  /** 2.8.9 (e7 2026-11-21): ONE parsed graph per change sequence, shared by every assembly-snapshot build at that sequence
   * (any source). Each build re-read and re-parsed all ~7,900 states (1.5–4.5 s, ~250 MiB transient); after a burst of builds
   * the process kept that churn as a ~1.2 GiB plateau. The key is the snapshot tag's own graph part, read in the build's
   * transaction: the newest change sequence plus the alias count and newest alias. Every record write adds a change row
   * under the climbing write lock and aliases are never reassigned, so an equal key means the same states and aliases.
   * Only snapshot builds share it; every write still loads its own graph under the lock. The old graph is released before
   * a new one is parsed, so at most one is held. */
  private snapshotGraph?:{key:string;states:SourceSnapshot['states'];aliases:SourceSnapshot['aliases']}|undefined;
  /** 2.10.0 (e7 2026-11-21): the graph a delivery leaves, staged inside its transaction under the write lock and keyed by
   * the key that transaction will have committed. A snapshot build adopts it only when its own key equals that key, so a
   * delivery that rolled back (its sequence numbers are never reused) is never adopted. */
  private pendingSnapshotGraph?:{key:string;states:SourceSnapshot['states'];aliases:SourceSnapshot['aliases']}|undefined;
  private async snapshotGraphKey(client:Pick<PoolClient,'query'>){
    const sequence=(await client.query('SELECT coalesce(max(sequence),0)::text sequence FROM climbing.changes')).rows[0].sequence as string;
    const alias=(await client.query("SELECT count(*)::text count,coalesce(max(created_at),'epoch'::timestamptz)::text newest FROM climbing.aliases")).rows[0];
    return sequence+'\0'+alias.count+'\0'+alias.newest;
  }
  /** r2101 (2026-11-21, r2100 rolled back at heapUsed 917 MiB): never more than one held graph. A staged graph whose key
   * the database has moved past (another writer between the delivery and the build) is dropped, never kept beside the
   * fresh parse; held graphs are dropped before any parse. */
  private async sharedSnapshotGraph(client:PoolClient){
    const key=await this.snapshotGraphKey(client);
    if(this.pendingSnapshotGraph&&this.pendingSnapshotGraph.key!==key)this.pendingSnapshotGraph=undefined;
    // A staged graph with the same key (a delivery that changed nothing, e.g. an identical re-delivery) is the same graph:
    // keep one (b9 2026-11-22: two held at one key survived every reuse until a real write).
    if(this.snapshotGraph?.key===key){this.pendingSnapshotGraph=undefined;
      return {states:this.snapshotGraph.states,aliases:this.snapshotGraph.aliases,reused:true,followed:false};}
    if(this.pendingSnapshotGraph?.key===key){this.snapshotGraph=this.pendingSnapshotGraph;this.pendingSnapshotGraph=undefined;
      return {states:this.snapshotGraph.states,aliases:this.snapshotGraph.aliases,reused:true,followed:true};}
    this.snapshotGraph=undefined;
    const {states,aliases}=await this.sourceSnapshot(client);
    // A delivery that committed during this parse staged a newer graph: this one is stale, so it is used once, not held.
    if(!this.pendingSnapshotGraph)this.snapshotGraph={key,states,aliases};
    return {states,aliases,reused:false,followed:false};
  }
  /** "The graph follows the writes" (2.10.0, e7 2026-11-21: every delivery cost two full parses, its own and the next
   * snapshot build's). After a delivery's records are written, inside its transaction under the climbing write lock, the
   * shared graph is staged as the delivery leaves it: the states it loaded, with exactly its changed rows read back and
   * parsed as loadGraph does, in loadGraph's id order, and the alias rows as sourceSnapshot reads them. So a snapshot body
   * from it is byte-identical to one from a fresh load. Any failure only skips the staging: the next build parses as before. */
  /** Held graphs, for tests and the memory line: at most one at any time (r2101). */
  heldSnapshotGraphs(){return (this.snapshotGraph?1:0)+(this.pendingSnapshotGraph?1:0);}
  /** A delivery makes every held graph stale once it commits; it drops them before its own parse (r2101), so its parse is
   * the only full graph in the heap. A rollback costs one re-parse at the next build, nothing else. */
  private dropSnapshotGraphs(){this.snapshotGraph=undefined;this.pendingSnapshotGraph=undefined;}
  private async stageSnapshotGraph(client:PoolClient,current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>){
    // A build that ran during this delivery may have set the shared graph again from the pre-delivery state.
    this.dropSnapshotGraphs();
    try{
      const key=await this.snapshotGraphKey(client);
      const reread=new Map((await client.query('SELECT state FROM climbing.records WHERE id=ANY($1::text[])',[[...changed.keys()]])).rows
        .map(row=>{const state=RecordStateSchema.parse(row.state);return [state.record.id,state] as const;}));
      const states=new Map<string,RecordState>();
      for(const row of (await client.query('SELECT id FROM climbing.records ORDER BY id')).rows){const id=row.id as string,state=reread.get(id)??current.get(id);
        if(!state)return;states.set(id,state);}
      const aliasRows=(await client.query('SELECT alias,record_id FROM climbing.aliases LIMIT 250001')).rows;
      if(aliasRows.length>250000)return;
      // r2110 (b9 2026-11-22 04:03Z, heldGraphs 2 on r2101): a build that finished its parse while this stage awaited its
      // queries stored the pre-commit graph beside it. Set the staged graph and drop any shared one in one synchronous step.
      this.snapshotGraph=undefined;
      this.pendingSnapshotGraph={key,states,aliases:new Map<string,string>(aliasRows.map(row=>[row.alias,row.record_id]))};
    }catch{this.pendingSnapshotGraph=undefined;}
  }
  private async buildAssemblySnapshot(client:PoolClient,sourceId:string){
    {
      const t0=performance.now();
      const {states,aliases,reused,followed}=await this.sharedSnapshotGraph(client);
      const t1=performance.now();
      const selected=new Set([...states].filter(([,state])=>state.record.sources.some(s=>s.sourceId===sourceId)).map(([id])=>id));
      for(const [alias,id] of aliases)if(alias.startsWith(sourceId+':')||alias.includes(':'+sourceId+':'))selected.add(id);
      // Include independent siblings beneath every retained ancestor. Otherwise
      // a producer could mistake an ancestor added by reference closure for an
      // unused source container and attempt to retire someone else's context.
      let previousSize=-1;
      while(previousSize!==selected.size){
        previousSize=selected.size;
        for(const id of selected){const r=states.get(id)?.record;if(!r)continue;
          for(const ref of [r.parentId,r.variantOfId,r.sectorId,r.parkingId,...r.sectorIds,...r.segmentIds,...ropedReferences(r),...characteristicReferences(r)])if(ref)selected.add(ref);}
        for(const [,state] of states)if(state.record.stage!=='ARCHIVED'&&state.record.parentId&&selected.has(state.record.parentId))selected.add(state.record.id);
        if(selected.size>50000)throw Error('Climb assembly snapshot exceeds its record bound');
      }
      const t2=performance.now();
      const heads=(await client.query('SELECT climb_id,revision,revision_id,operation,context_ids FROM climbing.climb_heads WHERE source_id=$1',[sourceId])).rows;
      // Boundary checks need unrelated neighbours too. Keep this read-only
      // inventory separate from source claims so it cannot be retired as context.
      const boundaryRecords=[...states.values()].map(s=>s.record).filter(r=>
        ['REGION','AREA','SECTOR'].includes(r.kind)&&r.stage!=='ARCHIVED'&&r.stage!=='BUSTED');
      if(boundaryRecords.length>50000)throw Error('Climb boundary inventory exceeds its record bound');
      const listed=[...aliases].filter(([,id])=>selected.has(id));
      // Off by default: the list as before. On, it also names aliases of records the source no longer holds (retained-aliases.ts).
      const result={sourceId,aliases:snapshotRetainedAliasesOn()?[...listed,...retainedSourceAliases(states,aliases,selected,sourceId)]:listed,
        boundaryRecords,
        // The assembler reads the record model it was built with: search areas go out without exploration details.
        records:[...selected].flatMap(id=>{const found=states.get(id),s=found&&withoutExploration(found);return s?[{...s,
          independent:s.createdByHuman||Object.keys(s.corrections).length>0||s.contributions.some(c=>!c.withdrawn&&!isClimbSourceContribution(c.key,sourceId,c.fields))}]:[];}),heads,
        imports:(()=>{
          // One record map for every import (it was rebuilt per UPSERT head: 51 × 7,898 entries for one source).
          let records:Map<string,ClimbingRecord>|undefined;
          return heads.filter(h=>h.operation==='UPSERT').flatMap(h=>{const r=states.get(h.climb_id)?.record;if(!r||r.stage==='ARCHIVED')return [];
            records??=new Map([...states].map(([id,s])=>[id,s.record]));
            return [{id:r.id,complete:isClimbComplete({...r,media:mediaForRecord(r,records)})}];});})()};
      const t3=performance.now(),ms=(a:number,b:number)=>Math.round(b-a);
      return {result,timings:{loadMs:ms(t0,t1),closureMs:ms(t1,t2),assembleMs:ms(t2,t3),records:result.records.length,states:states.size,graphReused:reused,graphFollowedWrite:followed}};
    }
  }
  async acceptClimb(client:PoolClient,payload:RockSuiteClimbDelivery,released:readonly string[]){
    this.dropSnapshotGraphs();
    const {states:current,aliases}=await this.sourceSnapshot(client),changed=new Map<string,RecordState>(),adopted=new Map<string,string>();
    const carried=new Set<string>(),receivedAt=new Date().toISOString();
    const prefix='rocksuite:'+payload.sourceId+':';
    for(const input of payload.records){
      if(payload.operation==='WITHDRAW'&&input.id!==payload.climbId)continue;
      if(input.referenceRevision!==undefined){const existing=current.get(input.id)?.record;
        if(!existing||existing.revision!==input.referenceRevision||existing.kind!==input.fields.kind||existing.parentId!==input.fields.parentId||
          existing.kind==='CLIFF'&&(existing.stage==='ARCHIVED'||existing.name!==input.fields.name||
            canonicalValue(existing.spatial)!==canonicalValue(input.fields.spatial)))
          throw new CoreConflict('SOURCE_REVISION_CONFLICT','Referenced container changed after assembly');
        continue;
      }
      const resolved=aliases.get(input.id)??input.id;
      if(resolved!==input.id)throw new CoreConflict('DELIVERY_CONFLICT','Resolve the permanent climb identity before delivery');
      for(const alias of new Set([input.id,...input.aliases])){
        const existing=aliases.get(alias)??adopted.get(alias)??(current.has(alias)?alias:undefined);
        // A named rule (2.8.4): re-assembling cannot change who owns an alias, and Rockingest re-assembled the old 409 every
        // 45–70 s (Serra da Freita, 2026-11-21); a 422 is held. Only an alias that moved after the assembly read the owner is
        // still a 409, re-read and re-assemble (duplicate-containers.ts aliasCollisionIsRace).
        if(existing&&existing!==input.id){
          const row=aliases.has(alias)?(await client.query(`SELECT a.created_at,(SELECT max(c.created_at) FROM climbing.changes c
            WHERE c.record_id=a.record_id AND c.operation='MERGE') merged_at FROM climbing.aliases a WHERE a.alias=$1`,[alias])).rows[0]:undefined;
          if(row&&aliasCollisionIsRace({assemblyCompletedAt:payload.assembly.completedAt,aliasCreatedAt:row.created_at,ownerMergedAt:row.merged_at}))
            throw new CoreConflict('DELIVERY_CONFLICT','A delivered alias moved to another record after assembly: '+alias);
          refuseDelivery(payload,'delivered_alias_owned_elsewhere',{recordId:input.id,alias,ownerId:existing});
        }
        if(!aliases.has(alias))adopted.set(alias,input.id);
      }
      let before=current.get(input.id);
      if(before){
        for(const replacement of input.replaces){
          const old:Contribution|undefined=before.contributions.find(c=>c.key===replacement.key);
          if(!old||!isClimbSourceContribution(old.key,payload.sourceId,old.fields)||old.revision!==replacement.revision&&!old.withdrawn)throw new CoreConflict('SOURCE_REVISION_CONFLICT','A replaced contribution changed after assembly');
          if(!old.withdrawn)before={...before,contributions:before.contributions.map(c=>c.key===old.key?{...c,withdrawn:true,revision:c.revision+1}:c)};
        }
        if(before.contributions.some(c=>!c.withdrawn&&isClimbSourceContribution(c.key,payload.sourceId,c.fields)&&c.key!==prefix+input.id))
          throw new CoreConflict('SOURCE_REVISION_CONFLICT','The producer must reconcile its retained contributions');
      }
      // A served-by contribution (shared-parking.ts) names a parking another source prints, as the owner shows it now:
      // it can never create, move or re-parent one. A stale copy is re-assembled, like a changed context reference.
      if(payload.operation==='UPSERT'&&servesParkingOnly({key:prefix+input.id,fields:input.fields,assertedFields:input.assertedFields})){
        const shown=current.get(input.id);
        if(!shown||shown.record.stage==='ARCHIVED'||shown.record.kind!=='PARKING'||!shown.contributions.some(c=>!c.withdrawn&&
          c.key.startsWith('rocksuite:')&&!c.key.startsWith(prefix)&&!servesParkingOnly(c)))
          throw new CoreConflict('DELIVERY_CONFLICT','A shared parking must be one another source prints: '+input.id);
        if(shown.record.parentId!==input.fields.parentId||canonicalValue(shown.record.spatial.point)!==canonicalValue(input.fields.spatial.point))
          throw new CoreConflict('SOURCE_REVISION_CONFLICT','The shared parking changed after assembly: '+input.id);
      }
      const publicMarked=payload.operation==='UPSERT'&&payload.assembly.publication==='MARKED_PENDING';
      if(publicMarked&&before&&(before.reviewHold||before.pendingUpdate||before.pendingCompletion||before.record.review==='PENDING'))
        refuseDelivery(payload,'marked_public_other_review_pending',{recordId:input.id});
      const placementMark=publicMarked?input.unverified?.find(isCliffPlacementMark):undefined;
      if(placementMark){
        const candidate=input.fields.climb!.rockId!,actual=current.get(candidate)?.record;
        const cliff=payload.records.find(r=>r.id===candidate)!;
        const positioned=(spatial:ClimbingRecord['spatial'])=>Boolean(spatial.point||spatial.footprint||spatial.measurement);
        if(actual&&(actual.kind!=='CLIFF'||actual.stage==='ARCHIVED'||actual.parentId!==input.fields.climb!.sectorId))
          refuseDelivery(payload,'marked_cliff_current_identity_changed',{recordId:input.id,cliffId:candidate});
        if(cliff.referenceRevision===undefined&&positioned(cliff.fields.spatial)&&
          (!actual||canonicalValue(actual.spatial)!==canonicalValue(cliff.fields.spatial)))
          refuseDelivery(payload,'marked_cliff_position_not_independently_established',{recordId:input.id,cliffId:candidate});
        const spatial=input.fields.spatial;
        if(positioned(spatial)&&canonicalValue(spatial)!==canonicalValue(before?.record.spatial)&&
          (!spatial.evidenceIds.length||!spatial.evidenceIds.every(id=>input.evidenceIds.includes(id)&&!placementMark.evidenceIds?.includes(id))))
          refuseDelivery(payload,'marked_climb_position_not_independently_established',{recordId:input.id});
      }

      if(payload.operation==='UPSERT'){
        if(input.fields.container?.guideMaps.status==='PENDING'&&before?.record.container?.guideMaps.status&&
          before.record.container.guideMaps.status!=='PENDING')
          refuseDelivery(payload,'pending_assessment_cannot_replace_verified_map',{recordId:input.id});
        if(input.fields.climb?.processing?.some(work=>work.element==='location'&&work.sourceAssessment)){
          const root=before?.record,cliff=current.get(input.fields.climb.rockId!)?.record;
          const placed=(r:ClimbingRecord|undefined)=>Boolean(r&&(r.spatial.point||r.spatial.footprint||r.spatial.measurement));
          if(placed(root)||placed(cliff)||root?.climb?.omissions.some(omission=>omission.element==='location'))
            refuseDelivery(payload,'pending_assessment_cannot_replace_verified_location',{recordId:input.id});
        }
      }
      let fields=input.fields;
      // Pending work may update other facts while the last accepted, directly assigned set stays visible.
      if(before&&['AREA','REGION','SECTOR'].includes(fields.kind)&&!fields.container?.guideMaps){
        const retained=before.contributions.find(c=>c.key===prefix+input.id&&!c.withdrawn)?.fields;
        const maps=retained?.media.filter(m=>m.kind==='SOURCE_MAP')??[];
        if(maps.length)fields={...fields,media:[...fields.media.filter(m=>m.kind!=='SOURCE_MAP'),...maps],
          ...(retained?.container?{container:retained.container}:{})};
      }
      // Unverified readings keep the time the owner first received each path's mark across re-deliveries.
      const retained=before?.contributions.find(c=>c.key===prefix+input.id);
      const marked=retained?.unverified;
      const unverified=input.unverified?.map(mark=>({...mark,since:marked?.find(m=>pathKey(m)===pathKey(mark))?.since??receivedAt}));
      const claim={key:prefix+input.id,revision:input.revision,withdrawn:payload.operation==='WITHDRAW'&&input.id===payload.climbId,
        fields,claimIds:input.evidenceIds,...(input.publicationDate!==undefined?{publicationDate:input.publicationDate}:{}),
        ...(input.assertedFields?{assertedFields:input.assertedFields}:{}),...(unverified?{unverified}:{}),
        ...(publicMarked&&input.id===payload.climbId?{markedReview:retained?.markedReview??{requestId:payload.assembly.id}}:{})};
      const previous=before?.contributions.find(c=>c.key===claim.key);
      // 2.8.9 (e7 2026-11-21): a re-delivery stating exactly what the owner holds for this key (fields, evidence, publication,
      // asserted fields, unverified marks, withdrawal) keeps the held contribution and its revision. Content-free deliveries
      // (15% of consecutive pairs, train 16) then bump no record revision, change row or snapshot tag, and leave every
      // other climb's referenceRevision current. contribute() returns the state unchanged for an equal revision and content.
      if(previous&&previous.revision<claim.revision&&sameContribution(previous,claim))claim.revision=previous.revision;
      // A neighbour can carry an older, unchanged shared parent. It cannot overwrite a newer contribution.
      if(previous&&previous.revision>claim.revision){
        if(canonicalValue(previous.fields)!==canonicalValue(claim.fields)||previous.withdrawn!==claim.withdrawn)
          throw new CoreConflict('SOURCE_REVISION_CONFLICT','A supporting record changed after assembly');
        continue;
      }
      // A delivery that still needs a person is pending in Rockdev. A missing flag stays accepted.
      // An already public record keeps the accepted snapshot; the new claim waits as an overlay.
      const review=payload.assembly.humanReview==='REQUIRED'&&!publicMarked&&payload.operation==='UPSERT'?{requestId:payload.assembly.id}:undefined;
      const completion=payload.operation==='WITHDRAW'&&payload.withdrawal?.kind==='PENDING_COMPLETION'?{requestId:payload.withdrawal.requestId}:undefined;
      const next=applyDeliveredClaim(before,input.id,claim,review,completion,input.id===payload.climbId);
      const publicIssue=publicMarked?markedReviewUpdateIssue(before,next,claim):undefined;
      if(publicIssue)refuseDelivery(payload,publicIssue,{recordId:input.id});
      carried.add(input.id);
      if(canonicalValue(next)!==canonicalValue(current.get(input.id)))changed.set(input.id,{...next,record:{...next.record,revision:(current.get(input.id)?.record.revision??0)+1}});
    }
    // Retiring a source must not strand another source's or an editor's work.
    // This preserves identity context only; it never invents source structure.
    const protectedContext=protectedClimbContext(new Map([...current,...changed]),payload.sourceId,released);
    for(const id of released){
      if(protectedContext.has(id))continue;
      const before=changed.get(id)??current.get(id),claim=before?.contributions.find(c=>c.key===prefix+id&&!c.withdrawn);
      if(!before||!claim)continue;
      // Another source or a human retains its own contribution and history.
      const next=contribute(before,{...claim,withdrawn:true,revision:claim.revision+1});
      changed.set(id,{...next,record:{...next.record,revision:(current.get(id)?.record.revision??0)+1}});
    }
    for(const retirement of payload.retireLegacyContext){
      const before=changed.get(retirement.id)??current.get(retirement.id);
      const old=before?.contributions.find(c=>c.key===retirement.key);
      if(!before||!old||!isClimbSourceContribution(old.key,payload.sourceId,old.fields)||old.revision!==retirement.revision&&!old.withdrawn)
        throw new CoreConflict('SOURCE_REVISION_CONFLICT','Legacy context changed after assembly');
      if(!['REGION','AREA','SECTOR','BOULDER','CLIFF'].includes(before.record.kind))
        throw new CoreConflict('DELIVERY_CONFLICT','Legacy retirement must identify source context');
      if(old.withdrawn)continue;
      const next=contribute(before,{...old,revision:old.revision+1,withdrawn:true});
      changed.set(retirement.id,{...next,record:{...next.record,revision:before.record.revision+1}});
    }
    // The climb's next delivery answers its producer's announcement (rocksuite.climb-obsolete.v1): what it carries is
    // current again, even unchanged, and the climb leaves every mark it made on its old and new context.
    for(const [id,state] of new Map([...current,...changed])){
      if(!state.producerMarks?.length)continue;
      const next=releaseProducerMarks(carried.has(id)?clearProducerMark(state,prefix+id):state,payload.climbId);
      if(next!==state)changed.set(id,{...next,record:{...next.record,revision:(current.get(id)?.record.revision??0)+1}});
    }
    if(payload.operation==='UPSERT'){
      // No second copy of a place the source already has (duplicate-containers.ts, e7 2026-11-21).
      const root=payload.records.find(r=>r.id===payload.climbId)!;
      const duplicate=duplicateContainerSameSource(current,changed,payload.sourceId,
        root.unverified?.some(isCliffPlacementMark)?root.fields.climb?.rockId??undefined:undefined);
      if(duplicate)refuseDelivery(payload,'duplicate_container_same_source',duplicate);
      // A walk names only rocks of its own sector (2.10.0): refused 422, not the graph check's 409 a producer would retry.
      const outside=approachRockScope(current,changed);
      if(outside)refuseDelivery(payload,'approach_rock_outside_sector',outside);
      assertImportedBoundaries([...new Map([...current,...changed]).values()].map(s=>s.record),new Set(payload.records.map(r=>r.id)));
    }
    await this.persistGraph(client,{id:'service:rockingest',decisionId:payload.assembly.id},payload.idempotencyKey,current,changed,adopted,'CLIMB_DELIVERY');
    await this.stageSnapshotGraph(client,current,changed);
    const graph=new Map([...current,...changed].map(([id,s])=>[id,s.record])),record=graph.get(payload.climbId)!;
    const root=payload.records.find(r=>r.id===payload.climbId)!;
    return !root.fields.climb?.processing?.some(p=>p.source||p.sourceAssessment)&&
      !root.unverified?.some(isCliffPlacementMark)&&isClimbComplete({...record,media:mediaForRecord(record,graph)});
  }
  /** One Rockingest-fed venue (rocksuite.facility-contribution.v1), inside the facility ledger's transaction holding the
   * climbing write lock. Identity comes from explicit outside identities only: alias rows, and the venues' current
   * externalIds (people may enter them in Rockdev). Names and proximity never join venues. */
  async acceptFacility(client:PoolClient,payload:RockSuiteFacilityContribution,head:FacilityHead|undefined):Promise<FacilityAcceptance>{
    const {states:current,aliases}=await this.sourceSnapshot(client);
    const canonical=(id:string)=>aliases.get(id)??id,target=payload.record.id,key=facilityContributionKey(payload.facilityId);
    const refuse=(code:string,detail:Record<string,unknown>):never=>{throw new FacilityLedgerConflict(code,409,{facilityId:payload.facilityId,recordId:target,...detail});};
    if(canonical(target)!==target)refuse('facility_identity_mismatch',{recordId:canonical(target),reason:'merged'});
    const before=current.get(target);
    if(before&&before.record.kind!=='CLIMBING_FACILITY')refuse('facility_identity_conflict',{reason:'record_not_a_facility',recordIds:[target]});
    let next:RecordState;
    if(payload.operation==='WITHDRAW'){
      const venue=canonical(head!.recordId);
      if(venue!==target)refuse('facility_identity_mismatch',{recordId:venue,reason:'head'});
      const previous=before?.contributions.find(c=>c.key===key);
      if(!before||!previous)throw new CoreConflict('SOURCE_REVISION_CONFLICT','The withdrawn facility contribution is unavailable');
      // The accepted values stay as history; only the statement is withdrawn. People's corrections and the seed remain.
      next=contribute(before,{...previous,revision:payload.revision,withdrawn:true});
    }else{
      const owners=new Map<string,Set<string>>(),own=(alias:string,id:string)=>{const set=owners.get(alias)??new Set<string>();set.add(id);owners.set(alias,set);};
      const delivered=new Set(payload.record.aliases);
      for(const alias of delivered){const row=aliases.get(alias);if(row)own(alias,canonical(row));}
      for(const [id,state] of current)if(state.record.kind==='CLIMBING_FACILITY')
        for(const alias of facilityAliases(state.record))if(delivered.has(alias))own(alias,id);
      const venues=new Set([...owners.values()].flatMap(set=>[...set]));
      if(head)venues.add(canonical(head.recordId));
      const aliasOwners=Object.fromEntries([...owners].map(([alias,set])=>[alias,[...set].sort()]));
      if(venues.size>1)refuse('facility_identity_conflict',{reason:'aliases_span_venues',recordIds:[...venues].sort(),aliases:aliasOwners});
      const [venue]=venues;
      if(venue!==undefined&&venue!==target)refuse('facility_identity_mismatch',{recordId:venue,reason:head&&canonical(head.recordId)===venue?'head':'aliases',aliases:aliasOwners});
      if(venue===undefined&&before)refuse('facility_identity_conflict',{reason:'no_shared_identity',recordIds:[target]});
      const holders=(before?.contributions??[]).filter(c=>!c.withdrawn&&c.key.startsWith(FACILITY_CONTRIBUTION_PREFIX)&&c.key!==key)
        .map(c=>c.key.slice(FACILITY_CONTRIBUTION_PREFIX.length)).sort();
      if(holders.length)refuse('facility_identity_conflict',{reason:'venue_held_by_other_facility',recordIds:[target],facilityIds:holders});
      const parentId=payload.record.fields.parentId,parent=parentId?current.get(parentId)?.record:undefined;
      if(parentId&&(!parent||canonical(parentId)!==parentId||!['REGION','AREA'].includes(parent.kind)||parent.stage==='ARCHIVED'))
        refuse('facility_parent_unavailable',{parentId});
      // No field mask: an unknown, empty or null value states nothing, so the seed and people keep what it leaves open.
      const claim:Contribution={key,revision:payload.revision,withdrawn:false,fields:payload.record.fields,claimIds:payload.record.evidenceIds};
      next=before?contribute(before,claim):newSourceRecord(target,claim);
    }
    const changed=new Map<string,RecordState>(),adopted=new Map<string,string>();
    if(canonicalValue(next)!==canonicalValue(before))changed.set(target,{...next,record:{...next.record,revision:(before?.record.revision??0)+1}});
    if(payload.operation==='UPSERT')for(const alias of new Set([target,...payload.record.aliases]))if(!aliases.has(alias))adopted.set(alias,target);
    await this.persistGraph(client,{id:'service:rockingest',decisionId:payload.assembly.id},payload.idempotencyKey,current,changed,adopted,'FACILITY_DELIVERY');
    const record=(changed.get(target)??before!).record;
    return {recordId:target,recordRevision:record.revision,published:publishedFacility(record),
      outcome:payload.operation==='WITHDRAW'?'WITHDRAWN':!before?'CREATED':changed.has(target)?'UPDATED':'UNCHANGED'};
  }
  /** The producer's view of every venue (archived included) and its accepted heads. Values are accepted records. */
  async facilitySnapshot():Promise<FacilitySnapshot>{
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='15s'");
      const rows=(await client.query(`SELECT id,state FROM climbing.records WHERE state#>>'{record,kind}'='CLIMBING_FACILITY' ORDER BY id COLLATE "C" LIMIT 20001`)).rows;
      if(rows.length>20000)throw Error('Facility inventory exceeds its bound');
      const ids=rows.map(row=>row.id as string),byRecord=new Map<string,Set<string>>(),canonical=new Map<string,string>();
      for(const row of (await client.query('SELECT alias,record_id FROM climbing.aliases WHERE record_id=ANY($1::text[]) LIMIT 250001',[ids])).rows){
        const set=byRecord.get(row.record_id)??new Set<string>();set.add(row.alias);byRecord.set(row.record_id,set);canonical.set(row.alias,row.record_id);}
      const heads=(await client.query('SELECT facility_id,record_id,revision,revision_id,operation FROM climbing.facility_heads ORDER BY facility_id LIMIT 20001')).rows;
      if(heads.length>20000)throw Error('Facility heads exceed their bound');
      const through=String((await client.query('SELECT coalesce(max(sequence),0)::text value FROM climbing.changes')).rows[0].value);
      await client.query('COMMIT');
      return FacilitySnapshotSchema.parse({schemaVersion:1,contract:'rocksuite.facility-snapshot.v1',rulesVersion:FACILITY_RULES_VERSION,through,
        facilities:rows.map(row=>{const state=RecordStateSchema.parse(row.state),record=state.record;
          return {id:record.id,revision:record.revision,record,
            aliases:[...new Set([...byRecord.get(record.id)??[],...facilityAliases(record)])].sort(),
            contributions:state.contributions.map(c=>({key:c.key,revision:c.revision,withdrawn:c.withdrawn})),
            createdByHuman:state.createdByHuman,
            corrected:{fields:Object.keys(state.corrections).sort(),
              facility:Object.hasOwn(state.corrections,'facility')?state.facilityCorrections??[...FACILITY_PROPERTIES]:[]}};}),
        // A head names the venue it was accepted on; a venue people merged since is listed under its surviving identity.
        heads:heads.map(h=>({facilityId:h.facility_id,recordId:canonical.get(h.record_id)??h.record_id,revision:Number(h.revision),
          revisionId:h.revision_id,operation:h.operation}))});
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  async withdrawSource(client:PoolClient,actor:CoreActor,mutationId:string,current:Map<string,RecordState>,changed:Map<string,RecordState>){
    await this.persistGraph(client,actor,mutationId,current,changed,new Map(),'SOURCE_WITHDRAWAL');
  }
  async projectSources(client:PoolClient,actor:CoreActor,mutationId:string,inputs:readonly SourceContribution[],snapshot?:SourceSnapshot){
    if(inputs.length>5000)throw Error('Source projection exceeds its transaction bound');
    for(const input of inputs)assertNoPendingSourceAssessment(input.contribution.fields);
    if(snapshot&&snapshot.client!==client)throw Error('Source snapshot belongs to another transaction client');
    const {states:current,aliases:retainedAliases}=snapshot??await this.sourceSnapshot(client);
    const aliases=new Map(retainedAliases);
    const adopted=new Map<string,string>(),changed=new Map<string,RecordState>();
    for(const input of inputs){
      const id=aliases.get(input.id)??input.id;RecordIdSchema.parse(id);
      for(const alias of new Set([id,...input.aliases])){
        RecordIdSchema.parse(alias);
        const owner=aliases.get(alias)??adopted.get(alias)??(current.has(alias)?alias:undefined);
        if(owner&&owner!==id)throw new CoreConflict('DELIVERY_CONFLICT','A source alias belongs to another record');
        if(!aliases.has(alias))adopted.set(alias,id);
      }
      const before=changed.get(id)??current.get(id),claim=input.contribution;
      const next=before?contribute(before,claim):claim.withdrawn?RecordStateSchema.parse({
        record:{...claim.fields,id,revision:1,stage:'ARCHIVED'},createdByHuman:false,contributions:[claim],corrections:{}}):newSourceRecord(id,claim);
      if(next!==before)changed.set(id,{...next,record:{...next.record,revision:(current.get(id)?.record.revision??0)+1}});
    }
    for(const [alias,id] of adopted)aliases.set(alias,id);
    for(const [id,initial] of changed){
      let state=initial;
      const references=new Set<string>();
      for(const fields of [state.record,state.corrections,...(state.derivations?[state.derivations]:[]),...state.contributions.map(c=>c.fields),...(state.priorEditions??[]).map(c=>c.fields)])
        for(const ref of [...ropedReferences(fields),...characteristicReferences(fields),fields.parentId,fields.sectorId,fields.parkingId,...fields.sectorIds??[],...fields.segmentIds??[],
          ...fields.media?.flatMap(m=>[...m.problemIds,...m.presentation?.routes.map(r=>r.problemId)??[]])??[]])if(ref)references.add(ref);
      for(const ref of references){const target=aliases.get(ref);if(target&&target!==ref)state=replaceRecordReferences(state,ref,target);}
      changed.set(id,state);
    }
    await this.persistGraph(client,actor,mutationId,current,changed,adopted,'CONTRIBUTE');
    // The findings describe the graph as committed, including owner grouping and generated context.
    await refreshImportFindings(client,new Map([...current,...changed]));
  }
  /** What imports still lack, for editors (what they may read) or one source's producer. */
  async importFindings(raw:unknown,visibilities:readonly Visibility[]|null){return listImportFindings(this.pool,raw,visibilities);}
  private async persistGraph(client:PoolClient,actor:CoreActor,mutationId:string,current:Map<string,RecordState>,
    changed:Map<string,RecordState>,adopted:Map<string,string>,operation:string,identitySeed=mutationId,geometry=false){
    // A signed spatial amendment cannot silently edit membership or neighbouring records.
    if(geometry&&(actor.id!=='service:rockingest'||operation!=='EDIT'||adopted.size))
      throw new CoreConflict('DELIVERY_CONFLICT','Invalid geometry authority');
    for(const [id,next] of changed){
      const prior=current.get(id)?.routeHistory;
      if(prior&&(next.record.kind!=='ROUTE'||canonicalValue(prior)!==canonicalValue(next.routeHistory)))
        throw new CoreConflict('DELIVERY_CONFLICT','A historical route must retain its lifecycle decision');
    }
    // A factual discipline correction changes the grade scale, not the people
    // who voted or the permanent consensus lock. Re-evaluate actual votes.
    for(const [id,state] of changed)if(current.has(id)&&current.get(id)!.record.kind!==state.record.kind){
      const resolved=await this.communityRatingState(client,state);
      changed.set(id,{...resolved,record:{...resolved.record,revision:state.record.revision}});
    }
    // Reject an explicitly incompatible container parent before the automatic
    // grouper can fill missing context. This applies to every command path.
    const proposed=new Map([...current,...changed]);
    for(const {record} of changed.values())if(record.parentId&&['REGION','AREA','SECTOR'].includes(record.kind)){
      const parent=proposed.get(record.parentId)?.record;
      if(record.kind==='REGION'||!parent||!(record.kind==='AREA'?['REGION']:['AREA','REGION']).includes(parent.kind))
        throw new CoreConflict('DELIVERY_CONFLICT','Containers require the immediate parent level: region, area, sector');
    }
    // User rule 2026-11-20: trad and sport always are on cliffs. No write puts a route or pitch on a boulder.
    const onBoulder=routeOnBoulderWrite(current,changed);
    if(onBoulder)throw new CoreConflict('DELIVERY_CONFLICT','Routes and pitches belong on a cliff, not a boulder: '+onBoulder);
    // Technical passages (2.8.0) reach records only once every reader accepts them (approach-passages-gate.ts).
    const passages=approachPassagesAllowed()?undefined:passagesWrite(current,changed);
    if(passages)throw new CoreConflict('DELIVERY_CONFLICT','Technical passages wait until every reader accepts them: '+passages);
    const scope=passageClimbScope(current,changed);
    if(scope)throw new CoreConflict('DELIVERY_CONFLICT','A passage serves only climbs of its approach\'s sector: '+scope);
    // The rocks an approach reaches (2.10.0) reach records only once every reader accepts them (approach-rocks-gate.ts).
    const rocks=approachRocksAllowed()?undefined:rocksWrite(current,changed);
    if(rocks)throw new CoreConflict('DELIVERY_CONFLICT','The rocks an approach reaches wait until every reader accepts them: '+rocks);
    const redirects=new Map<string,string>();
    const policy=(await client.query('SELECT policy FROM climbing.grouping_policy_revisions ORDER BY revision DESC LIMIT 1')).rows[0];
    if(!geometry&&policy&&!['CLIMB_DELIVERY','SOURCE_WITHDRAWAL','COMMUNITY_VOTE','FACILITY_DELIVERY','ACCEPT_REVIEW'].includes(operation)){
      const grouped=await reconcileAutomaticGrouping(new Map([...current,...changed]),GroupingPolicySchema.parse(policy.policy).distances,
        new PostgisGroupingGeometry(client),this.groupingIdentity(identitySeed),redirects,
        operation==='GROUPING_POLICY'?undefined:geographicChanges(current,changed),current);
      for(const [id,state] of grouped){
        changed.set(id,{...state,record:{...state.record,revision:(current.get(id)?.record.revision??0)+1}});
        if(!current.has(id))adopted.set(id,id);
      }
    }
    if(!geometry&&!['CLIMB_DELIVERY','SOURCE_WITHDRAWAL','COMMUNITY_VOTE','FACILITY_DELIVERY','ACCEPT_REVIEW'].includes(operation))
      for(const [id,state] of completePhysicalHierarchy(new Map([...current,...changed]),this.groupingIdentity(identitySeed))){
        changed.set(id,{...state,record:{...state.record,revision:(current.get(id)?.record.revision??0)+1}});
        if(!current.has(id))adopted.set(id,id);
      }
    // Moving an authored rock or container also moves its climbs' explicit
    // organisational ancestry. This is an editor command, never source assembly.
    if(!geometry&&!['CLIMB_DELIVERY','SOURCE_WITHDRAWAL','FACILITY_DELIVERY','ACCEPT_REVIEW'].includes(operation)){
      const graph=new Map([...current,...changed]);
      for(const [id,state] of graph){
        const record=state.record,c=record.climb;if(!c||record.stage==='ARCHIVED')continue;
        const rock=c.rockId?graph.get(c.rockId)?.record:undefined;
        const rockMoved=rock&&changed.has(rock.id)&&current.get(rock.id)?.record.parentId!==rock.parentId;
        const parentId=c.ownership==='ROCK'?record.parentId:rockMoved?rock.parentId:record.parentId;
        const sectorId=c.ownership==='ROCK'?rock?.parentId??null:parentId;
        const sector=sectorId?graph.get(sectorId)?.record:undefined;
        const area=sector?.parentId?graph.get(sector.parentId)?.record:undefined;
        const region=area?.parentId?graph.get(area.parentId)?.record:undefined;
        if(sector&&sector.kind!=='SECTOR'||area&&area.kind!=='AREA'||region&&region.kind!=='REGION')continue;
        const climb={...c,sectorId,areaId:area?.id??null,regionId:region?.id??null};
        if(parentId===record.parentId&&canonicalValue(climb)===canonicalValue(c))continue;
        const next={...state,corrections:{...state.corrections,climb,...(parentId!==record.parentId?{parentId}:{})}};
        changed.set(id,{...next,record:{...resolveRecordState(next),revision:(current.get(id)?.record.revision??0)+1}});
      }
    }
    // All creation paths, including sealed Rockingest deliveries, resolve area leads here. With progressive exploration
    // the find is recorded and the area stays open; without it the first find closes the area.
    for(const [id,state] of (this.options.progressiveSearchAreas?recordSearchAreaDiscoveries:consumeSearchAreas)(current,changed,mutationId,new Date().toISOString()))changed.set(id,state);
    // Adding an alias changes what consumers must resolve, even when every
    // scalar source value stayed the same. Give replicas a retained event.
    for(const id of [...adopted.values(),...redirects.values()])if(!changed.has(id)&&current.has(id)){
      const before=current.get(id)!;changed.set(id,{...before,record:{...before.record,revision:before.record.revision+1}});
    }
    await this.authorizeWrite(client,actor,[...changed.values()].map(state=>state.record),new Set([...changed.keys()].filter(id=>!current.has(id))));
    // Neighbouring display outlines are recomputed by the outline reconciler after commit; only records whose
    // shape really moved get a revision then. They do not authorize the caller to edit hidden siblings.
    const outlinesDirty=outlinesMayChange(current,changed);
    for(const [id,state] of detachBrokenExtensions(new Map([...current,...changed]),current))changed.set(id,state);
    for(const [id,state] of changed){
      const priorPresentation=current.get(id)?.mapPresentations;
      if((priorPresentation||state.mapPresentations)&&canonicalValue(priorPresentation)!==canonicalValue(state.mapPresentations)&&
        (actor.id!=='service:rockingest'||operation!=='EDIT'||!geometry||!RecordStateSchema.safeParse(state).success))
        throw new CoreConflict('DELIVERY_CONFLICT','Preserve signed map presentation');
      const before=current.get(id),decisions=state.artworkPurposes??[];
      const previous=before?.artworkPurposes??[];
      if(canonicalValue(previous)!==canonicalValue(decisions)){
        const decision=decisions.at(-1);
        if(!before||!decision||!geometry||actor.id!=='service:rockingest'||operation!=='EDIT'||
           decision.revision!==before.record.revision+1||
           canonicalValue(decisions.slice(0,-1))!==canonicalValue(previous.filter(d=>d.mapId!==decision.mapId))||
           changed.size!==1||!RecordStateSchema.safeParse(state).success)
          throw new CoreConflict('DELIVERY_CONFLICT','Only one signed artwork decision may change');
        const record=before.record;
        const group=state.record.media.filter(m=>m.kind==='SOURCE_MAP'&&m.source?.mapId===decision.mapId);
        const refs=group.map(({id,assetId,revision,sha256:hash,source})=>({id,assetId,revision,hash,source}));
        if(canonicalValue(refs)!==canonicalValue(decision.references))
          throw new CoreConflict('DELIVERY_CONFLICT','Artwork references changed');
        // A new group can carry a purpose in the same signed edit. Rebuild
        // the only allowed attachment from the prior state and this group.
        const existing=record.media.some(m=>m.kind==='SOURCE_MAP'&&m.source?.mapId===decision.mapId);
        const maps=record.container?.guideMaps;
        if(maps&&maps.status!=='PRESENT')
          throw new CoreConflict('DELIVERY_CONFLICT','Protected guide map assessment');
        const base=existing?{...before,record:{...record,revision:decision.revision}}:
          editRecord(before,{expectedRevision:record.revision,mutationId,reset:[],patch:{
            media:[...record.media,...group],...(record.container&&maps?{container:{...record.container,
              guideMaps:{status:'PRESENT',mapIds:[...maps.mapIds,decision.mapId]}}}:{})}});
        if(canonicalValue(state)!==canonicalValue({...base,artworkPurposes:decisions}))
          throw new CoreConflict('DELIVERY_CONFLICT','Unexpected change alongside artwork');
      }
      const prior=current.get(id)?.documentaryPhotos??[],roles=state.documentaryPhotos??[];
      if(!prior.length&&!roles.length)continue;
      if(prior.length>roles.length||prior.some((m,i)=>canonicalValue(roles[i])!==canonicalValue(m))||
         (roles.length>prior.length&&(actor.id!=='service:rockingest'||operation!=='EDIT'||roles.length!==prior.length+1))||
         !RecordStateSchema.safeParse(state).success)
        throw new CoreConflict('DELIVERY_CONFLICT','Preserve signed documentary assets and citations');
    }
    try{const records=[...new Map([...current,...changed]).values()].map(state=>state.record);assertClimbingGraph(records);assertImportedBoundaries(records);}
    catch(error){throw new CoreConflict('DELIVERY_CONFLICT',error instanceof Error?error.message:'Invalid climbing hierarchy');}
    const dependants=(await client.query(`WITH RECURSIVE affected(id) AS (
      SELECT record_id FROM climbing.read_dependencies WHERE target_id=ANY($1::text[])
      UNION SELECT r.record_id FROM climbing.read_dependencies r JOIN affected a ON a.id=r.target_id
    ) SELECT r.id,r.state,climbing.record_audiences(r.id) audiences,climbing.projection_scope(r.id) projection_scope
      FROM affected a JOIN climbing.records r ON r.id=a.id ORDER BY r.id`,[[...changed.keys()]])).rows;
    for(const state of changed.values())await client.query(`INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)
      ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,state=excluded.state,updated_at=clock_timestamp()`,
      [state.record.id,state.record.revision,JSON.stringify(state)]);
    for(const dependant of dependants){
      if(changed.has(dependant.id))continue;
      const scope=(await client.query('SELECT climbing.record_audiences($1) audiences,climbing.projection_scope($1) projection_scope',[dependant.id])).rows[0];
      if(canonicalValue(scope.audiences)===canonicalValue(dependant.audiences)&&canonicalValue(scope.projection_scope)===canonicalValue(dependant.projection_scope))continue;
      const state=RecordStateSchema.parse(dependant.state);state.record.revision++;
      await client.query('UPDATE climbing.records SET revision=$2,state=$3,updated_at=clock_timestamp() WHERE id=$1',
        [state.record.id,state.record.revision,JSON.stringify(state)]);changed.set(state.record.id,state);
    }
    for(const [alias,id] of adopted)await client.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$2)',[alias,redirects.get(id)??id]);
    for(const [from,to] of redirects)await client.query('UPDATE climbing.aliases SET record_id=$2 WHERE record_id=$1',[from,to]);
    for(const state of changed.values())await client.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,[state.record.id,state.record.revision,current.has(state.record.id)?operation:'CREATE',
      actor.id,actor.decisionId,mutationId,JSON.stringify(state)]);
    if(outlinesDirty)await markOutlinesDirty(client,mutationId);
  }
  /** One editor command may create a parent and children or change a complete
   * shared approach. Revision checks, relationships and its receipt are atomic. */
  async batch(actor:CoreActor,raw:ClimbingCommandBatch){
    const batch=ClimbingCommandBatchSchema.parse(raw),sha=digest(batch),client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const previous=(await client.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,batch.mutationId])).rows[0];
      if(previous){if(previous.request_sha256!==sha)throw new CoreConflict('DELIVERY_CONFLICT','The mutation identity already describes another request');
        await this.authorizeWrite(client,actor,previous.response.records);
        await client.query('COMMIT');return {...previous.response,replayed:true};}
      const current=await this.loadGraph(client);
      const changed=new Map<string,RecordState>(),adopted=new Map<string,string>();
      const acceptedReviews:{before:RecordState;after:RecordState}[]=[];
      for(const command of batch.commands){
        if(command.operation==='ACCEPT_REVIEW'){
          const graph=new Map([...current,...changed]);
          const ids=recordsAcceptedWith(command.id,graph);
          for(const id of ids)if(changed.has(id))throw new CoreConflict('DELIVERY_CONFLICT','A batch changes each identity once');
          for(const id of ids){
            const before=graph.get(id)!;
            const accepted=await this.normalizeAliases(client,acceptReview(before,id===command.id?command.expectedRevision:before.record.revision));
            if(changed.has(accepted.record.id))throw new CoreConflict('DELIVERY_CONFLICT','A batch changes each identity once');
            changed.set(accepted.record.id,accepted);graph.set(id,accepted);
            acceptedReviews.push({before,after:accepted});
          }
          continue;
        }
        let state:RecordState;
        if(command.operation==='CREATE'||command.operation==='CREATE_PLACE'){
          const record=command.operation==='CREATE'?command.record:placeCreationRecord(command);
          if(await this.load(client,record.id))throw new CoreConflict('DELIVERY_CONFLICT','The identity already exists');
          if(command.operation==='CREATE_PLACE'){
            if(command.parentId){const parent=(changed.get(command.parentId)??current.get(command.parentId))?.record;
              if(!parent||parent.revision!==command.expectedParentRevision||['ARCHIVED','BUSTED'].includes(parent.stage))
                throw new CoreConflict('REVISION_CONFLICT','The selected parent changed or is unavailable');}
            if(command.observedAt&&Date.parse(command.observedAt)>Date.now()+30_000)throw new CoreConflict('DELIVERY_CONFLICT','The observation time is in the future');
            if(command.kind==='SEARCH_AREA')record.spatial.footprint=await new PostgisGroupingGeometry(client).searchRadius(record,command.radiusMetres!,true);
          }
          state=this.humanState(actor,batch.mutationId,record);adopted.set(state.record.id,state.record.id);
        }else{
          const before=await this.loadForEdit(client,command.id);
          if(command.operation==='SEARCH_AREA_EXPLORATION'&&!this.options.progressiveSearchAreas)
            throw new CoreConflict('DELIVERY_CONFLICT','Progressive exploration is not switched on');
          state=command.operation==='PHOTO_ORDER'?orderPhotos(before,command):command.operation==='PROBLEM_LIFECYCLE'?problemLifecycle(before,command):
            command.operation==='CONFIRM'?confirmRecord(before,command,actor.id,new Date().toISOString()):command.operation==='OBSERVE'?observeRecord(before,{...command.observation,mutationId:batch.mutationId},actor.id,Date.now(),
            'field:'+digest([batch.mutationId,before.record.id])):command.operation==='EDIT'?
            this.editorEdit(actor,before,{...command.edit,mutationId:batch.mutationId}):applyPlaceCommand(before,command,
              {mutationId:batch.mutationId,actorId:actor.id,recordedAt:Date.now(),evidenceId:'field:'+digest([batch.mutationId,before.record.id]),
                records:new Map([...current,...changed]),...(command.operation==='SEARCH_AREA_RADIUS'?
                  {radiusFootprint:await new PostgisGroupingGeometry(client).searchRadius(before.record,command.radiusMetres)}:{})});
        }
        state=await this.normalizeAliases(client,state);
        if(changed.has(state.record.id))throw new CoreConflict('DELIVERY_CONFLICT','A batch changes each identity once');
        changed.set(state.record.id,state);
      }
      const requested=[...changed.keys()];
      await this.authorizeWrite(client,actor,[...changed.values()].map(s=>s.record),
        new Set(batch.commands.flatMap(c=>c.operation==='CREATE'?[c.record.id]:c.operation==='CREATE_PLACE'?[c.id]:[])));
      const operation=batch.commands.some(c=>c.operation==='ACCEPT_REVIEW')?'ACCEPT_REVIEW':'EDIT';
      await this.persistGraph(client,actor,batch.mutationId,current,changed,adopted,operation);
      for(const item of acceptedReviews){
        const receipt=reviewReceipt(item.before,item.after);if(!receipt)continue;
        await client.query(`INSERT INTO climbing.review_receipts(record_id,revision,request_id,actor_id,contribution_key,fields)
          VALUES($1,$2,$3,$4,$5,$6::jsonb)`,[item.after.record.id,item.after.record.revision,receipt.requestId,actor.id,receipt.contributionKey,JSON.stringify(receipt.fields)]);
      }
      const sequence=(await client.query('SELECT max(sequence)::text sequence FROM climbing.changes')).rows[0].sequence as string;
      const response={records:requested.map(id=>changed.get(id)!.record),sequence,replayed:false};
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,authorization_decisions,request) VALUES($1,$2,$3,$4,$5,$6)',
        [actor.id,batch.mutationId,sha,JSON.stringify(response),JSON.stringify(actor.authorizations??[]),JSON.stringify(batch)]);
      await client.query('COMMIT');return response;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  async access(actor:CoreActor,raw:AccessCommand){
    const command=AccessCommandSchema.parse(raw),request={operation:'ACCESS',command},sha=digest(request),mutationId=command.request.mutationId;
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const previous=(await client.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,mutationId])).rows[0];
      if(previous){if(previous.request_sha256!==sha)throw new CoreConflict('DELIVERY_CONFLICT','The operation identity already describes another request');
        await this.authorizeWrite(client,actor,previous.response.records);await client.query('COMMIT');return {...previous.response.result,replayed:true};}
      const current=await this.loadGraph(client),records=new Map([...current].map(([id,state])=>[id,state.record]));
      const readable=actor.scope?new Set<string>((await client.query('SELECT id FROM climbing.editor_readable_ids($1::text[])',[actor.scope])).rows.map(row=>row.id)):undefined;
      const scope=actor.scope??['PUBLIC','MEMBERS','PRIVATE'],sectors=[...records.values()].filter(r=>r.kind==='SECTOR');
      const displayed=command.operation==='CREATE_PARKING'?[]:await sectorOutlines(client,sectors,scope,false,this.pool),
        shapes=new Map(displayed.map(r=>[r.id,r.spatial.footprint]));
      const reduced=reduceAccessCommand(records,command,actor.id,new Date().toISOString(),shapes,readable),changed=new Map<string,RecordState>(),adopted=new Map<string,string>();
      for(const [id,record] of reduced.changed){
        const before=current.get(id);
        if(before){const {id:_,revision:__,...fields}=record;
          const patch=Object.fromEntries(Object.entries(fields).filter(([key,value])=>canonicalValue(value)!==canonicalValue(before.record[key as keyof ClimbingRecord])));
          changed.set(id,editRecord(before,{mutationId,expectedRevision:before.record.revision,patch,reset:[]}));
        }else{changed.set(id,newHumanRecord(record));adopted.set(id,id);}
      }
      if(changed.size)await this.persistGraph(client,actor,mutationId,current,changed,adopted,'EDIT');
      const retained=new Map([...reduced.required].flatMap(id=>{const state=current.get(id);return state?[[id,state.record] as const]:[]}));
      for(const [id,state] of changed)retained.set(id,state.record);
      const response={records:[...retained.values()],result:reduced.result};
      await this.authorizeWrite(client,actor,response.records,new Set(adopted.keys()));
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,authorization_decisions,request) VALUES($1,$2,$3,$4,$5,$6)',
        [actor.id,mutationId,sha,JSON.stringify(response),JSON.stringify(actor.authorizations??[]),JSON.stringify(request)]);
      await client.query('COMMIT');return reduced.result;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  async edit(actor:CoreActor,id:string,edit:Edit){
    return this.mutate(actor,edit.mutationId,{operation:'EDIT',id,edit},async client=>{
      const current=await this.loadForEdit(client,id);
      return {state:this.editorEdit(actor,current,edit),operation:'EDIT',aliases:[]};
    });
  }
  /** An owner repair, not an editor action: drop one correction no person made, so the field resolves from the
   * record's sources again even when they no longer state it (the editor's reset refuses that). */
  async dropOwnerCorrection(actor:CoreActor,id:string,field:keyof RecordState['corrections'],mutationId:string,expectedRevision:number){
    return this.mutate(actor,mutationId,{operation:'DROP_OWNER_CORRECTION',id,field,expectedRevision},async client=>{
      const current=await this.loadForEdit(client,id);
      if(current.record.revision!==expectedRevision)throw new CoreConflict('REVISION_CONFLICT','Record changed; preview again');
      if(current.createdByHuman)throw new CoreConflict('DELIVERY_CONFLICT','A record a person created keeps its corrections');
      const {[field]:_dropped,...corrections}=current.corrections,next:RecordState={...current,corrections};
      return {state:{...next,record:resolveRecordState(next)},operation:'EDIT',aliases:[]};
    });
  }
  async field(actor:CoreActor,id:string,raw:FieldEdit){
    const edit=FieldEditSchema.parse(raw);
    return this.mutate(actor,edit.mutationId,{operation:'FIELD',id,edit},async client=>{
      const current=await this.loadForEdit(client,id);
      const row=(await client.query('SELECT state FROM climbing.changes WHERE record_id=$1 AND revision=$2',
        [current.record.id,edit.expectedRevision])).rows[0];
      if(!row)throw new CoreConflict('REVISION_CONFLICT','The saved owner revision is unavailable');
      const basis=RecordStateSchema.parse(row.state).record,patch=fieldPatch(current.record,basis,edit);
      return {state:editRecord(current,{mutationId:edit.mutationId,expectedRevision:current.record.revision,patch,reset:[]}),
        operation:'EDIT',aliases:[]};
    });
  }
  async observe(actor:CoreActor,id:string,observation:Observe){
    return this.mutate(actor,observation.mutationId,{operation:'OBSERVE',id,observation},async client=>{
      const current=await this.loadForEdit(client,id);
      return {state:observeRecord(current,observation,actor.id,Date.now(),'field:'+digest([observation.mutationId,current.record.id])),operation:'OBSERVE',aliases:[]};
    });
  }
  /** Only the owner's private provider poller calls this. Provider evidence can
   * refresh bytes and route presentation, never assert a human correction or
   * change publication scope, climbing identity, coordinates or development. */
  async syncProviderMedia(raw:MediaSnapshotContent,verify:()=>Promise<MediaSnapshotProof>){
    const input=MediaSnapshotContentSchema.parse(raw),hash=canonicalHash(input);
    const identity=canonicalHash(['media-provider',input.provider,input.placeId,input.revision]);
    const mutationId=`${identity.slice(0,8)}-${identity.slice(8,12)}-5${identity.slice(13,16)}-a${identity.slice(17,20)}-${identity.slice(20,32)}`;
    return this.mutate({id:'service:media:'+input.provider,decisionId:'provider:'+hash},mutationId,{operation:'MEDIA_PROVIDER',content:input},async client=>{
      const proof=await verify();if(canonicalHash(proof.content)!==hash)throw new CoreConflict('SOURCE_REVISION_CONFLICT','Media changed during synchronization');
      const current=await this.load(client,input.placeId);if(!current)throw new CoreUnavailable('Media owner unavailable');
      const previous=current.providerMedia?.find(snapshot=>snapshot.provider===input.provider&&snapshot.placeId===input.placeId);
      if(previous&&BigInt(previous.revision)>BigInt(input.revision))return {state:current,operation:'MEDIA',aliases:[],unchanged:true};
      if(input.assetIds.some(id=>current.record.media.some(media=>media.id===id&&media.provider&&media.provider!==input.provider)))
        throw new CoreConflict('DELIVERY_CONFLICT','Media identity belongs to another provider');
      const state={...current,providerMedia:[...(current.providerMedia??[]).filter(snapshot=>snapshot.provider!==input.provider||snapshot.placeId!==input.placeId),input]};
      return {state:{...state,record:resolveRecordState(state)},operation:'MEDIA',aliases:[],evidence:proof};
    });
  }
  async attachMedia(actor:CoreActor,id:string,raw:MediaAttach,verify:()=>Promise<MediaProof>){
    const request=MediaAttachSchema.parse(raw);
    return this.mutate(actor,request.mutationId,{operation:'MEDIA',id,request},async client=>{
      const current=await this.loadForEdit(client,id);
      if(current.record.revision!==request.expectedRevision)throw new CoreConflict('REVISION_CONFLICT','The record changed');
      const proof=await verify(),binding=await this.load(client,proof.placeId);
      if(binding?.record.id!==current.record.id)throw new CoreConflict('DELIVERY_CONFLICT','The provider asset belongs to another climbing record');
      const existing=current.record.media.find(media=>media.id===proof.media.id);
      if(existing?.provider&&existing.provider!==request.provider)throw new CoreConflict('DELIVERY_CONFLICT','The media identity belongs to another provider');
      const media=[...current.record.media.filter(media=>media.id!==proof.media.id),{...proof.media,visibility:request.visibility}];
      return {state:editRecord(current,{mutationId:request.mutationId,expectedRevision:request.expectedRevision,patch:{media},reset:[]},[proof.media]),
        operation:'MEDIA',aliases:[],evidence:proof};
    });
  }
  async merge(actor:CoreActor,input:Merge):Promise<CoreReceipt>{
    const request=MergeSchema.parse(input),sha=digest({operation:'MERGE',...request}),client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const prior=(await client.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,request.mutationId])).rows[0];
      if(prior){if(prior.request_sha256!==sha)throw new CoreConflict('DELIVERY_CONFLICT','The mutation identity already describes another request');
        await this.authorizeWrite(client,actor,[prior.response.record]);
        await client.query('COMMIT');return {...prior.response,replayed:true} as CoreReceipt;}
      const response=await this.mergeLocked(client,actor,request,sha,{});
      await client.query('COMMIT');return response;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  /** One identity merge inside the caller's transaction, which holds the climbing write lock. Only the archived-twins pass
   * (archived-twins.ts) may merge an ARCHIVED source into a live target; every other merge joins two live records. */
  private async mergeLocked(client:PoolClient,actor:CoreActor,request:Merge,sha:string,options:{archivedSource?:boolean}):Promise<CoreReceipt>{
    {
      const current=await this.loadGraph(client);
      const source=current.get(request.sourceId),target=current.get(request.targetId);
      if(!source||!target||(source.record.stage==='ARCHIVED'&&!options.archivedSource)||target.record.stage==='ARCHIVED')throw new CoreUnavailable('Record unavailable');
      const beforeAliases=(await client.query('SELECT alias,record_id FROM climbing.aliases WHERE record_id=ANY($1::text[]) ORDER BY alias',[[request.sourceId,request.targetId]])).rows;
      const beforeHeads=(await client.query('SELECT * FROM climbing.climb_heads WHERE climb_id=ANY($1::text[]) OR $2=ANY(context_ids) ORDER BY source_id,climb_id',[[request.sourceId,request.targetId],request.sourceId])).rows;
      const combined=replaceRecordReferences(mergeRecordStates(target,source,request),request.sourceId,request.targetId);
      const resolved=await this.communityRatingState(client,combined,[request.sourceId]);
      // An archived twin's merge keeps the live twin's owner-computed grouping: re-resolving an assembled record clears what
      // no claim states (source-resolution.ts), and the grouping pass may not run for it (archived-twins, e7 2026-11-21).
      const keptGrouping=options.archivedSource&&target.record.grouping&&!resolved.record.grouping?{grouping:target.record.grouping}:{};
      const merged={...resolved,record:{...resolved.record,...keptGrouping,revision:target.record.revision+1}};
      const changed=new Map<string,RecordState>();changed.set(request.targetId,merged);
      changed.set(request.sourceId,{...source,record:{...source.record,stage:'ARCHIVED',revision:source.record.revision+1},
        corrections:{...source.corrections,stage:'ARCHIVED'}});
      for(const [id,state] of current){if(changed.has(id))continue;
        const rewritten=replaceRecordReferences(state,request.sourceId,request.targetId);
        if(canonicalValue(rewritten)!==canonicalValue(state))changed.set(id,{...rewritten,record:{...rewritten.record,revision:state.record.revision+1}});
      }
      await this.persistGraph(client,actor,request.mutationId,current,changed,new Map(),'MERGE');
      const sequence=(await client.query('SELECT max(sequence)::text sequence FROM climbing.changes')).rows[0].sequence as string;
      await client.query(`UPDATE climbing.climb_heads SET context_ids=ARRAY(SELECT DISTINCT CASE WHEN x=$1 THEN $2 ELSE x END
        FROM unnest(context_ids) x ORDER BY 1) WHERE $1=ANY(context_ids)`,[request.sourceId,request.targetId]);
      const heads=(await client.query('SELECT * FROM climbing.climb_heads WHERE climb_id=ANY($1::text[]) ORDER BY revision DESC',[[request.sourceId,request.targetId]])).rows;
      for(const sourceId of new Set(heads.map(h=>h.source_id))){
        const versions=heads.filter(h=>h.source_id===sourceId),head=versions[0]!;
        const contexts=[...new Set(versions.filter(h=>h.operation==='UPSERT').flatMap(h=>h.context_ids as string[]))].sort();
        await client.query('DELETE FROM climbing.climb_heads WHERE source_id=$1 AND climb_id=ANY($2::text[])',[sourceId,[request.sourceId,request.targetId]]);
        await client.query(`INSERT INTO climbing.climb_heads(source_id,climb_id,revision,revision_id,operation,context_ids) VALUES($1,$2,$3,$4,$5,$6)`,
          [sourceId,request.targetId,head.revision,head.revision_id,versions.some(h=>h.operation==='UPSERT')?'UPSERT':'WITHDRAW',contexts]);
      }
      await client.query('UPDATE climbing.aliases SET record_id=$2 WHERE record_id=$1',[request.sourceId,request.targetId]);
      const afterAliases=(await client.query('SELECT alias,record_id FROM climbing.aliases WHERE record_id=ANY($1::text[]) ORDER BY alias',[[request.sourceId,request.targetId]])).rows;
      const afterHeads=(await client.query('SELECT * FROM climbing.climb_heads WHERE (source_id::text,climb_id) IN (SELECT source_id,climb_id FROM jsonb_to_recordset($1::jsonb) AS h(source_id text,climb_id text)) OR climb_id=ANY($2::text[]) ORDER BY source_id,climb_id',
        [JSON.stringify(beforeHeads),[request.sourceId,request.targetId]])).rows;
      await client.query('INSERT INTO climbing.identity_merges(mutation_id,source_id,target_id,before_state,after_state,evidence) VALUES($1,$2,$3,$4,$5,$6)',
        [request.mutationId,request.sourceId,request.targetId,
          JSON.stringify({records:[...changed.keys()].flatMap(id=>current.has(id)?[current.get(id)]:[]),aliases:beforeAliases,heads:beforeHeads}),
          JSON.stringify({records:[...changed.values()],aliases:afterAliases,heads:afterHeads}),
          JSON.stringify(identityMatches([source.record,target.record])[0]??{confidence:'EXPLICIT',decisionId:actor.decisionId})]);
      const response={record:changed.get(request.targetId)!.record,sequence,replayed:false};
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,authorization_decisions) VALUES($1,$2,$3,$4,$5)',
        [actor.id,request.mutationId,sha,JSON.stringify(response),JSON.stringify(actor.authorizations??[])]);
      return response;
    }
  }
  /** Bounded owner pass. Only corroborated matches without human conflicts are
   * merged; revisions are checked again inside the normal merge transaction. */
  async reconcileIdentities(){
    if(!(await this.pool.query('SELECT 1 FROM climbing.contract_activation WHERE version=2 AND active')).rowCount)return 0;
    const through=(await this.pool.query("SELECT coalesce(max(sequence),0)::text through FROM climbing.changes WHERE operation<>'COMMUNITY_VOTE'")).rows[0].through;
    if(through===this.identityThrough)return 0;
    const reversed=(await this.pool.query(`SELECT coalesce(s.record_id,m.source_id) source_id,coalesce(t.record_id,m.target_id) target_id
      FROM climbing.identity_merge_reversals r JOIN climbing.identity_merges m ON m.mutation_id=r.merge_id
      LEFT JOIN climbing.aliases s ON s.alias=m.source_id LEFT JOIN climbing.aliases t ON t.alias=m.target_id LIMIT 100001`)).rows;
    if(reversed.length>100000)throw Error('Identity reversal bound exceeded');
    const excluded=new Set(reversed.map(r=>[r.source_id,r.target_id].sort().join('\0')));
    const rows=(await this.pool.query("SELECT state FROM climbing.records WHERE state#>>'{record,stage}'<>'ARCHIVED' ORDER BY id LIMIT 50001")).rows;
    if(rows.length>50000)throw Error('Identity matching bound exceeded');
    const states=new Map(rows.map(row=>{const s=RecordStateSchema.parse(row.state);return [s.record.id,s];}));
    let count=0;
    for(const match of identityMatches([...states.values()].map(s=>s.record)).filter(m=>m.confidence==='CORROBORATED'&&!excluded.has([m.leftId,m.rightId].sort().join('\0'))).slice(0,10)){
      const a=states.get(match.leftId)!,b=states.get(match.rightId)!;
      const [target,source]=b.createdByHuman&&!a.createdByHuman?[b,a]:[a,b];
      const h=digest(['rocksuite.identity.v2',target.record.id,target.record.revision,source.record.id,source.record.revision]);
      const mutationId=`${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
      try{await this.merge({id:'service:identity-v2',decisionId:'corroborated:'+digest(match.evidence)},
        {mutationId,sourceId:source.record.id,targetId:target.record.id,expectedSourceRevision:source.record.revision,
          expectedTargetRevision:target.record.revision,choices:{}});count++;}
      catch(error){if(!(error instanceof CoreConflict||error instanceof CoreUnavailable))throw error;}
    }
    this.identityThrough=through;return count;
  }
  /** Reversal is preview-bound and refuses to overwrite intervening work. The
   * retained snapshots also support explicit review when a simple reversal is
   * no longer possible. Votes remain immutable and permanent locks survive. */
  async reverseMerge(mutationId:string,mergeId:string,expectedSha?:string){
    const client=await this.pool.connect(),actor={id:'service:identity-reversal',decisionId:'operator:'+mutationId};
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const prior=(await client.query('SELECT response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,mutationId])).rows[0];
      if(prior){if(prior.response.mergeId!==mergeId)throw Error('Reversal mutation conflict');await client.query('COMMIT');return {...prior.response,replayed:true};}
      const audit=(await client.query('SELECT * FROM climbing.identity_merges WHERE mutation_id=$1',[mergeId])).rows[0];
      if(!audit|| (await client.query('SELECT 1 FROM climbing.identity_merge_reversals WHERE merge_id=$1',[mergeId])).rowCount)throw Error('Merge unavailable for reversal');
      const before=audit.before_state as {records:RecordState[];aliases:{alias:string;record_id:string}[];heads:Record<string,unknown>[]};
      const after=audit.after_state as typeof before,current=await this.loadGraph(client);
      if(after.records.some(s=>canonicalValue(current.get(s.record.id))!==canonicalValue(s)))throw Error('Merge has subsequent record changes; explicit reconciliation is required');
      const aliases=(await client.query('SELECT alias,record_id FROM climbing.aliases WHERE record_id=ANY($1::text[]) ORDER BY alias',[[audit.source_id,audit.target_id]])).rows;
      const heads=(await client.query('SELECT * FROM climbing.climb_heads WHERE (source_id::text,climb_id) IN (SELECT source_id,climb_id FROM jsonb_to_recordset($1::jsonb) AS h(source_id text,climb_id text)) OR climb_id=ANY($2::text[]) ORDER BY source_id,climb_id',
        [JSON.stringify(after.heads),[audit.source_id,audit.target_id]])).rows;
      if(canonicalValue(aliases)!==canonicalValue(after.aliases)||canonicalValue(JSON.parse(JSON.stringify(heads)))!==canonicalValue(after.heads))
        throw Error('Merge has subsequent identity or source deliveries; explicit reconciliation is required');
      const sha=digest({mergeId,before,after}),preview={mergeId,mutationId,sha,records:after.records.map(s=>s.record.id),applied:false,replayed:false};
      if(!expectedSha){await client.query('ROLLBACK');return preview;}
      if(expectedSha!==sha)throw Error('Reversal preview changed');
      await client.query('DELETE FROM climbing.aliases WHERE record_id=ANY($1::text[])',[[audit.source_id,audit.target_id]]);
      for(const alias of before.aliases)await client.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$2)',[alias.alias,alias.record_id]);
      await client.query('DELETE FROM climbing.climb_heads WHERE (source_id::text,climb_id) IN (SELECT source_id,climb_id FROM jsonb_to_recordset($1::jsonb) AS h(source_id text,climb_id text))',[JSON.stringify(after.heads)]);
      for(const h of before.heads)await client.query('INSERT INTO climbing.climb_heads(source_id,climb_id,revision,revision_id,operation,context_ids) VALUES($1,$2,$3,$4,$5,$6)',
        [h.source_id,h.climb_id,h.revision,h.revision_id,h.operation,h.context_ids]);
      const changed=new Map<string,RecordState>();
      const merged=current.get(audit.target_id)?.ratingAuthority;
      for(const old of before.records){
        let restored=RecordStateSchema.parse(old);
        if([audit.source_id,audit.target_id].includes(old.record.id)){
          if(merged)restored={...restored,ratingAuthority:{...merged,
            gradeEverEstablished:Boolean(merged.gradeEverEstablished||restored.ratingAuthority?.gradeEverEstablished),
            qualityEverEstablished:Boolean(merged.qualityEverEstablished||restored.ratingAuthority?.qualityEverEstablished)}};
          restored=await this.communityRatingState(client,restored);
        }
        changed.set(old.record.id,{...restored,record:{...restored.record,revision:current.get(old.record.id)!.record.revision+1}});
      }
      if(after.records.some(s=>!changed.has(s.record.id)))throw Error('Merge created derived records; explicit reconciliation is required');
      await this.persistGraph(client,actor,mutationId,current,changed,new Map(),'MERGE');
      await client.query('INSERT INTO climbing.identity_merge_reversals(mutation_id,merge_id) VALUES($1,$2)',[mutationId,mergeId]);
      const response={...preview,applied:true};
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response) VALUES($1,$2,$3,$4)',[actor.id,mutationId,sha,JSON.stringify(response)]);
      await client.query('COMMIT');return response;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  private async load(client:PoolClient,id:string):Promise<RecordState|undefined>{
    const row=(await client.query(`SELECT state FROM climbing.records WHERE id=coalesce((SELECT record_id FROM climbing.aliases WHERE alias=$1),$1)`,[id])).rows[0];
    return row?RecordStateSchema.parse(row.state):undefined;
  }
  private async loadForEdit(client:PoolClient,id:string):Promise<RecordState>{
    const state=await this.load(client,id);if(!state)throw new CoreUnavailable('Record unavailable');
    // Reads resolve every retained alias. A write uses the canonical ID returned
    // with its basis, so a merge cannot reinterpret another record's counter.
    if(state.record.id!==id)throw new CoreConflict('REVISION_CONFLICT','The saved identity changed; refresh its canonical record');
    return state;
  }
  /** One approach-terminal pass (see approach-terminals). The plan is computed on a read-only snapshot, outside the
   * write lock (the way network may be fetched); it is written under the lock only if every record it read for a changed
   * approach is still at the revision it saw, so a concurrent edit is never overwritten and simply causes the next pass.
   * Preview (apply=false) writes nothing. */
  /** The LEGACY_PIPELINE half of obsolete records (obsolete-records.ts): marks what only the retired pipeline holds and
   * no current delivery uses, and clears what no longer is. A preview writes nothing. */
  /** Owner passes that load the whole graph (terminals, derivations, obsolete records) run one at a time: each holds one or
   * two full graphs while it plans and writes, and on independent timers they stacked them (11-20: the API at 1.39 GB peak
   * of its 1.5 GiB limit with host swap full). A failed pass never blocks the next. */
  private passChain:Promise<unknown>=Promise.resolve();
  private serialPass<T>(run:()=>Promise<T>):Promise<T>{
    const next=this.passChain.then(run,run);this.passChain=next.catch(()=>undefined);return next;
  }
  /** Internal maintenance only. Never accept guide proof packets over a user route. */
  guideRecheck(proofs:unknown,expected?:string):Promise<ObsoleteRecordsPass>{
    return this.serialPass(()=>this.obsoleteRecordsNow({apply:expected!==undefined,guide:{proofs,expected}}));
  }
  obsoleteRecords(options:{apply:boolean}={apply:false}):Promise<ObsoleteRecordsPass>{return this.serialPass(()=>this.obsoleteRecordsNow(options));}
  private async obsoleteRecordsNow(options:{apply:boolean;guide?:{proofs:unknown;expected:string|undefined}}):Promise<ObsoleteRecordsPass>{
    const client=await this.pool.connect();
    try{
      await client.query(options.apply?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='30s'");
      if(options.apply)await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const current=await this.loadGraph(client);
      const used=new Set((await client.query<{id:string}>(`SELECT DISTINCT unnest(context_ids||climb_id) id FROM climbing.climb_heads
        WHERE operation='UPSERT'`)).rows.map(row=>row.id));
      // Only audited warning transitions may extend the recheck ledger. The
      // operator supplies page receipts via the private maintenance command.
      const prior=await client.query(`SELECT request->'guideConfirmations' proofs FROM climbing.mutations
        WHERE actor=$1 AND request->>'operation'='OBSOLETE_RECORDS' AND request ? 'guideConfirmations'`,[OBSOLETE_RECORDS_ACTOR]);
      const retained=prior.rows.flatMap(row=>GuideProofs.parse(row.proofs));
      const proposed=options.guide?GuideProofs.parse(options.guide.proofs):[];
      const confirmed=confirmedGuidePlaces(current,[...retained,...proposed]);
      const access=await client.query("SELECT request,request_sha256 FROM climbing.mutations WHERE actor=$1 AND request->>'operation'=$2",
        [ACCESS_REVIEW_ACTOR,ACCESS_REVIEW_OPERATION]);
      for(const row of access.rows)
        for(const id of confirmedGuideAccess(current,row.request,row.request_sha256))confirmed.add(id);
      const plan=planObsoleteRecords(current,used,new Date().toISOString(),confirmed);
      const review=options.guide?reviewGuideChanges(current,proposed,plan.changed):undefined;
      if(options.apply&&review&&plan.changed.size&&review.sha256!==options.guide?.expected)
        throw Error('Guide plan changed since preview');
      const through=async()=>String((await client.query('SELECT coalesce(max(sequence),0)::text value FROM climbing.changes')).rows[0].value);
      if(!options.apply||!plan.changed.size){const at=await through();await client.query('ROLLBACK');return {mutationId:null,through:at,entries:plan.entries,...(review?{guidePlan:review.sha256}:{})};}
      const mutationId=randomUUID(),actor={id:OBSOLETE_RECORDS_ACTOR,decisionId:OBSOLETE_RECORDS_DECISION};
      // A mark on the retired pipeline's own contributions: no grouping, hierarchy or ancestry work belongs to it, so it
      // persists like that pipeline's withdrawals do.
      await this.persistGraph(client,actor,mutationId,current,new Map(plan.changed),new Map(),'SOURCE_WITHDRAWAL');
      const request={operation:'OBSOLETE_RECORDS',records:[...plan.changed.keys()].sort(),
        ...(review?{guideConfirmations:review.support,guidePlan:review.sha256}:{})};
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
        [actor.id,mutationId,canonicalHash(request),JSON.stringify({mutationId,entries:plan.entries}),JSON.stringify(request)]);
      const at=await through();await client.query('COMMIT');
      return {mutationId,through:at,entries:plan.entries};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  /** One-off owner repairs (record-repairs.ts). `preview` plans on a read-only snapshot. `rehearse` applies inside the
   * transaction, reads what changed and rolls back: the house proof that a preview writes nothing and the counts are right.
   * `apply` re-plans under the write lock and writes only the reviewed plan (its sha256); an unchanged plan applied twice
   * finds nothing left. Unnamed approaches need every reader on core 2.8.2: apply refuses without who checked them. */
  /** Archived twins (archived-twins.ts): merges each archived twin into its live twin. preview reads only; rehearse merges in
   * one transaction, proves what moved and rolls back; apply needs the reviewed plan sha256 and who approved it (who@time). */
  archivedTwins(options:{mode:'preview'|'rehearse'|'apply';expectedSha256?:string;approvedBy?:string}){
    return this.serialPass(()=>this.archivedTwinsNow(options));
  }
  private async archivedTwinsNow(options:{mode:'preview'|'rehearse'|'apply';expectedSha256?:string;approvedBy?:string}){
    const writes=options.mode!=='preview';
    if(options.mode==='apply'&&(!/^[a-f0-9]{64}$/u.test(options.expectedSha256??'')||!/^\S+@\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z?\S*$/u.test(options.approvedBy??'')))
      throw Error('Apply names the reviewed plan sha256 and who approved it (who@time)');
    const client=await this.pool.connect();
    try{
      await client.query(writes?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='120s'");
      if(writes)await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const counters=async()=>(await client.query(`SELECT (SELECT coalesce(max(sequence),0) FROM climbing.changes)::text sequence,
        (SELECT count(*) FROM climbing.changes)::text changes,(SELECT count(*) FROM climbing.mutations)::text mutations,
        (SELECT count(*) FROM climbing.identity_merges)::text merges,(SELECT md5(string_agg(alias||':'||record_id,',' ORDER BY alias)) FROM climbing.aliases) aliases,
        (SELECT md5(string_agg(id||':'||revision,',' ORDER BY id)) FROM climbing.records) records`)).rows[0] as Record<string,string>;
      const before=await counters();
      const {states,aliases}=await this.sourceSnapshot(client);
      const plan=planArchivedTwins(states,aliases),planSha256=canonicalHash(plan.pairs);
      const response={mode:options.mode,planSha256,pairs:plan.pairs,excluded:plan.excluded,through:before.sequence,
        rehearsal:null as Record<string,unknown>|null};
      if(!writes||!plan.pairs.length){await client.query('ROLLBACK');return response;}
      if(options.mode==='apply'&&planSha256!==options.expectedSha256)throw Error('The archived twins differ from the reviewed preview; preview again');
      // Each pair under its own savepoint (e7 2026-11-21): it stays only when it proves out, otherwise it waits. A merge may
      // touch the two records and every record referencing the archived one (its references move); the live twin may change
      // only by gaining the archived twin's photos.
      const actor={id:'service:rockexplorer:archived-twins',decisionId:'e7:archived-twins-20261121'+(options.approvedBy?':'+options.approvedBy:'')};
      const merged:Record<string,unknown>[]=[],waited:Record<string,unknown>[]=[];
      for(const pair of plan.pairs){
        const allowed=new Set([pair.sourceId,pair.targetId]);
        for(const [id,state] of states)if(canonicalValue(replaceRecordReferences(state,pair.sourceId,pair.targetId))!==canonicalValue(state))allowed.add(id);
        await client.query('SAVEPOINT archived_twin');
        const mark=(await client.query('SELECT coalesce(max(sequence),0)::text s FROM climbing.changes')).rows[0].s as string;
        const graph=await this.loadGraph(client),targetBefore=graph.get(pair.targetId)!.record,sourceBefore=graph.get(pair.sourceId)!.record;
        const request=MergeSchema.parse({mutationId:randomUUID(),sourceId:pair.sourceId,targetId:pair.targetId,
          expectedSourceRevision:sourceBefore.revision,expectedTargetRevision:targetBefore.revision,choices:{}});
        await this.mergeLocked(client,actor,request,digest({operation:'MERGE',...request}),{archivedSource:true});
        const after=await this.loadGraph(client),targetAfter=after.get(pair.targetId)!.record;
        const revised=(await client.query<{id:string}>('SELECT DISTINCT record_id id FROM climbing.changes WHERE sequence>$1::bigint',[mark])).rows.map(row=>row.id);
        const left=Number((await client.query<{n:string}>('SELECT count(*)::text n FROM climbing.aliases WHERE record_id=$1',[pair.sourceId])).rows[0]!.n);
        const beforeMedia=new Map(targetBefore.media.map(m=>[m.id,canonicalValue(m)]));
        const keepsMedia=[...beforeMedia].every(([id,value])=>canonicalValue(targetAfter.media.find(m=>m.id===id))===value);
        const addedPhotos=targetAfter.media.filter(m=>!beforeMedia.has(m.id));
        const sameOrder=(()=>{const a=targetBefore.presentation,b=targetAfter.presentation;if(!a||!b)return canonicalValue(a)===canonicalValue(b);
          const {mediaOrder:ao,...ar}=a,{mediaOrder:bo,...br}=b;
          return canonicalValue(ar)===canonicalValue(br)&&ao.every(id=>bo.includes(id))&&bo.every(id=>ao.includes(id)||addedPhotos.some(m=>m.id===id));})();
        const changedFields=[...new Set([...Object.keys(targetBefore),...Object.keys(targetAfter)])].filter(key=>key!=='revision'&&
          canonicalValue((targetBefore as Record<string,unknown>)[key])!==canonicalValue((targetAfter as Record<string,unknown>)[key])).sort();
        const proof={kind:pair.kind,name:pair.name,sourceId:pair.sourceId,targetId:pair.targetId,metres:pair.metres,mutationId:request.mutationId,
          revisedWithinPlan:revised.every(id=>allowed.has(id)),aliasesLeftOnArchived:left,archivedStaysArchived:after.get(pair.sourceId)?.record.stage==='ARCHIVED',
          changedFields,addedPhotos:addedPhotos.filter(m=>m.kind==='PHOTO').length,
          onlyPhotosAdded:keepsMedia&&sameOrder&&changedFields.every(key=>key==='media'||key==='presentation')&&addedPhotos.every(m=>m.kind==='PHOTO')&&
            addedPhotos.length<=pair.photos};
        const ok=proof.revisedWithinPlan&&proof.aliasesLeftOnArchived===0&&proof.archivedStaysArchived&&proof.onlyPhotosAdded;
        if(ok){await client.query('RELEASE SAVEPOINT archived_twin');merged.push(proof);}
        else{await client.query('ROLLBACK TO SAVEPOINT archived_twin');waited.push(proof);}
      }
      const after=await counters();
      const proof={merged:merged.length,waited,mergedPairs:merged,changesAdded:Number(after.changes)-Number(before.changes),
        mergesAdded:Number(after.merges)-Number(before.merges)};
      if(options.mode==='rehearse'){await client.query('ROLLBACK');const afterRollback=await counters();
        return {...response,rehearsal:{...proof,before,afterRollback,unchangedAfterRollback:canonicalValue(afterRollback)===canonicalValue(before)}};}
      if(!merged.length){await client.query('ROLLBACK');return {...response,rehearsal:proof};}
      await client.query('COMMIT');return {...response,through:after.sequence,rehearsal:proof};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  recordRepair(kind:RecordRepairKind,options:{mode:'preview'|'rehearse'|'apply';expectedSha256?:string;readersChecked?:string}){
    return this.serialPass(()=>this.recordRepairNow(kind,options));
  }
  private async recordRepairNow(kind:RecordRepairKind,options:{mode:'preview'|'rehearse'|'apply';expectedSha256?:string;readersChecked?:string}){
    const writes=options.mode!=='preview';
    if(options.mode==='apply'){
      if(!/^[a-f0-9]{64}$/u.test(options.expectedSha256??''))throw Error('Apply names the reviewed plan sha256');
      if(kind==='approach-placeholder-names'&&(!unnamedApproachesEnabled(process.env)||!/^\S+@\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z?\S*$/u.test(options.readersChecked??'')))
        throw Error('Unnamed approaches wait until every reader runs core 2.8.2: CLIMBING_UNNAMED_APPROACHES on, and name who checked them (who@time)');
    }
    const client=await this.pool.connect();
    try{
      await client.query(writes?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='60s'");
      if(writes)await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const counters=async()=>(await client.query(`SELECT (SELECT coalesce(max(sequence),0) FROM climbing.changes)::text sequence,
        (SELECT count(*) FROM climbing.changes)::text changes,(SELECT count(*) FROM climbing.mutations)::text mutations,
        (SELECT md5(string_agg(id||':'||revision,',' ORDER BY id)) FROM climbing.records) records`)).rows[0] as Record<string,string>;
      const outside=async(ids:readonly string[])=>(await client.query(`SELECT md5(string_agg(id||':'||revision,',' ORDER BY id)) v
        FROM climbing.records WHERE NOT (id=ANY($1::text[]))`,[ids])).rows[0].v as string;
      const before=await counters();
      const current=await this.loadGraph(client);
      const touched=kind==='approach-placeholder-names'?new Set((await client.query<{id:string}>(`SELECT r.id FROM climbing.records r
        WHERE r.state#>>'{record,kind}' IN ('APPROACH','PATH_SEGMENT') AND r.state#>>'{record,name}' IN ('Approach','Approach segment')
          AND EXISTS(SELECT 1 FROM climbing.mutations m WHERE m.actor NOT LIKE 'service:%' AND m.request::text LIKE '%'||r.id||'%')`)).rows.map(row=>row.id)):new Set<string>();
      const plan=planRecordRepair(kind,current,touched),ids=[...plan.changed.keys()].sort();
      const planSha256=canonicalHash(plan.entries);
      const response={kind,mode:options.mode,planSha256,records:plan.entries.length,excluded:plan.excluded,entries:plan.entries,
        through:before.sequence,mutationId:null as string|null,rehearsal:null as Record<string,unknown>|null};
      if(!writes||!plan.changed.size){await client.query('ROLLBACK');return response;}
      if(options.mode==='apply'&&planSha256!==options.expectedSha256)throw Error('The repair changes differ from the reviewed preview; preview again');
      const outsideBefore=await outside(ids);
      const mutationId=randomUUID(),actor={id:`service:rockexplorer:${kind}`,decisionId:kind==='project-routes'?'user:proj-grade-20261110':'e7:approach-placeholder-20261120'};
      // Like the obsolete pass: a correction of what the owner itself resolved, with no grouping, hierarchy or ancestry work.
      await this.persistGraph(client,actor,mutationId,current,new Map(plan.changed),new Map(),'SOURCE_WITHDRAWAL');
      const request={operation:kind==='project-routes'?'PROJECT_ROUTES':'APPROACH_PLACEHOLDER_NAMES',planSha256,
        readersChecked:options.readersChecked??null,records:ids};
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
        [actor.id,mutationId,canonicalHash(request),JSON.stringify({mutationId,planSha256,records:ids.length,excluded:plan.excluded}),JSON.stringify(request)]);
      const after=await counters();
      const revised=(await client.query<{id:string}>(`SELECT DISTINCT record_id id FROM climbing.changes WHERE sequence>$1::bigint ORDER BY 1`,[before.sequence])).rows.map(row=>row.id);
      const proof={changesAdded:Number(after.changes)-Number(before.changes),mutationsAdded:Number(after.mutations)-Number(before.mutations),
        revisedExactlyThePlan:canonicalValue(revised)===canonicalValue(ids),outsideUnchanged:(await outside(ids))===outsideBefore};
      // After the rollback the counters must read as before (a delivery in between moves them; then rehearse again).
      if(options.mode==='rehearse'){await client.query('ROLLBACK');const afterRollback=await counters();
        return {...response,rehearsal:{...proof,before,afterRollback,unchangedAfterRollback:canonicalValue(afterRollback)===canonicalValue(before)}};}
      if(!proof.revisedExactlyThePlan||!proof.outsideUnchanged)throw Error('The repair touched records outside its plan; nothing was written');
      await client.query('COMMIT');return {...response,mutationId,through:after.sequence,rehearsal:proof};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  /** rocksuite.climb-obsolete.v1: the producer announces that a release changes these climbs. Their current contributions
   * are marked until the climb's next delivery carries them again; each (source, climb, generation) applies once. */
  async climbObsoleteNotice(raw:unknown):Promise<ClimbObsoleteReceipt>{
    const notice=ClimbObsoleteNoticeSchema.parse(raw),issued=Date.parse(notice.issuedAt);
    if(issued>Date.now()+NOTICE_FUTURE_TOLERANCE_MS)throw new ClimbObsoleteRefusal('notice_issued_in_future',400);
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const {states:current,aliases}=await this.sourceSnapshot(client);
      const merged=notice.climbIds.filter(id=>{const to=aliases.get(id);return to!==undefined&&to!==id;});
      if(merged.length)throw new ClimbObsoleteRefusal('climb_identity_merged',409,{climbIds:merged});
      const heads=new Map((await client.query<{climb_id:string;operation:string;context_ids:string[]}>(
        'SELECT climb_id,operation,context_ids FROM climbing.climb_heads WHERE source_id=$1 AND climb_id=ANY($2::text[])',
        [notice.sourceId,notice.climbIds])).rows.map(row=>[row.climb_id,row]));
      const received=new Map((await client.query<{climb_id:string;received:Date}>(`SELECT climb_id,max((receipt->>'receivedAt')::timestamptz) received
        FROM climbing.climb_deliveries WHERE source_id=$1 AND climb_id=ANY($2::text[]) GROUP BY climb_id`,
        [notice.sourceId,notice.climbIds])).rows.map(row=>[row.climb_id,new Date(row.received).getTime()]));
      const ids=new Map(notice.climbIds.map(id=>[id,climbObsoleteMutationId(notice.sourceId,id,notice.producerGeneration)]));
      const seen=new Set((await client.query<{id:string}>('SELECT mutation_id::text id FROM climbing.mutations WHERE actor=$1 AND mutation_id=ANY($2::uuid[])',
        [CLIMB_OBSOLETE_ACTOR,[...ids.values()]])).rows.map(row=>row.id));
      const changed=new Map<string,RecordState>(),marked:{climbId:string;records:number}[]=[],applied:string[]=[];
      const replayed:string[]=[],alreadyCurrent:string[]=[],notDelivered:string[]=[];
      for(const climbId of notice.climbIds){
        const head=heads.get(climbId);
        if(seen.has(ids.get(climbId)!)){replayed.push(climbId);continue;}
        if(!head||head.operation!=='UPSERT'){notDelivered.push(climbId);continue;}
        // Delivered again since the announcement was issued: it is already current, so nothing is left stale.
        if((received.get(climbId)??0)>=issued){alreadyCurrent.push(climbId);continue;}
        let records=0;
        for(const id of new Set([climbId,...head.context_ids])){
          const before=changed.get(id)??current.get(id);if(!before)continue;
          const next=markProducerUpdate(before,{key:climbSourceContributionKey(notice.sourceId,id),sourceId:notice.sourceId,climbId,
            producerGeneration:notice.producerGeneration,detail:notice.reason,issuedAt:notice.issuedAt});
          if(next===before)continue;
          records++;changed.set(id,{...next,record:{...next.record,revision:(current.get(id)?.record.revision??0)+1}});
        }
        marked.push({climbId,records});applied.push(climbId);
      }
      if(changed.size)await this.persistGraph(client,{id:CLIMB_OBSOLETE_ACTOR,decisionId:'rocksuite.climb-obsolete.v1'},randomUUID(),
        current,changed,new Map(),'CLIMB_DELIVERY');
      for(const climbId of applied){
        const request={contract:notice.contract,sourceId:notice.sourceId,climbId,producerGeneration:notice.producerGeneration};
        await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
          [CLIMB_OBSOLETE_ACTOR,ids.get(climbId),canonicalHash(request),JSON.stringify(marked.find(m=>m.climbId===climbId)),
            JSON.stringify({...request,reason:notice.reason,issuedAt:notice.issuedAt})]);
      }
      const through=String((await client.query('SELECT coalesce(max(sequence),0)::text value FROM climbing.changes')).rows[0].value);
      await client.query('COMMIT');
      return ClimbObsoleteReceiptSchema.parse({contract:'rocksuite.climb-obsolete-receipt.v1',schemaVersion:1,sourceId:notice.sourceId,
        producerGeneration:notice.producerGeneration,marked,replayed,alreadyCurrent,notDelivered,through});
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  approachTerminals(router:Parameters<typeof planApproachTerminals>[2],options:{apply:boolean;only?:ReadonlySet<string>;computed?:boolean}={apply:false}){
    return this.serialPass(()=>this.approachTerminalsNow(router,options));
  }
  /** The border audit (2.4.6): read-only, one REPEATABLE READ snapshot of the graph and the published outlines. */
  approachBorderAudit():Promise<BorderAudit&{through:string}>{return this.serialPass(()=>this.approachBorderAuditNow());}
  /** Read-only: stored unverified marks match the owner's rules (unverified-audit.ts). */
  async unverifiedAudit():Promise<UnverifiedAudit&{through:string}>{
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='30s'");
      const graph=await this.loadGraph(client);
      const through=(await client.query('SELECT coalesce(max(sequence),0)::text through FROM climbing.changes')).rows[0].through as string;
      await client.query('COMMIT');
      return {...auditUnverifiedReadings(graph),through};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  private async approachBorderAuditNow():Promise<BorderAudit&{through:string}>{
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='30s'");
      const graph=await this.loadGraph(client);
      const through=(await client.query('SELECT coalesce(max(sequence),0)::text through FROM climbing.changes')).rows[0].through as string;
      const outlines=new Map((await client.query<{record_id:string;shape_sha256:string;footprint:PublishedOutline['footprint']}>(
        'SELECT record_id,shape_sha256,footprint FROM climbing.outline_shapes WHERE scope=$1 AND footprint IS NOT NULL',
        [outlineScopeKey(REPLICA_OUTLINE_SCOPE)])).rows.map(row=>[row.record_id,{footprint:row.footprint,sha256:row.shape_sha256}]));
      await client.query('COMMIT');
      return {...auditApproachBorders(graph,outlines),through};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  private async approachTerminalsNow(router:Parameters<typeof planApproachTerminals>[2],options:{apply:boolean;only?:ReadonlySet<string>;computed?:boolean}):
    Promise<{plan:TerminalPlan;through:string;mutationId:string|null;stale:boolean}>{
    const client=await this.pool.connect();let graph:Map<string,RecordState>,outlines:Map<string,PublishedOutline>,through:string;
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='30s'");
      graph=await this.loadGraph(client);
      through=(await client.query('SELECT coalesce(max(sequence),0)::text through FROM climbing.changes')).rows[0].through;
      outlines=new Map((await client.query<{record_id:string;shape_sha256:string;footprint:PublishedOutline['footprint']}>(
        'SELECT record_id,shape_sha256,footprint FROM climbing.outline_shapes WHERE scope=$1 AND footprint IS NOT NULL',
        [outlineScopeKey(REPLICA_OUTLINE_SCOPE)])).rows.map(row=>[row.record_id,{footprint:row.footprint,sha256:row.shape_sha256}]));
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);client.release();throw error;}
    try{
      // A preview asks Valhalla the same questions but records no proof: a preview writes nothing.
      // Class methods are not copied by a spread: every method the planner may call is bound here, so a preview runs the
      // same code as apply (11-20: the preview lacked forPoints and measured parkings the old way).
      const planning=router&&!options.apply&&router.evidence?{...router,forLines:router.forLines.bind(router),
        ...(router.forPoints?{forPoints:router.forPoints.bind(router)}:{}),
        ...(router.authoredTrails?{authoredTrails:router.authoredTrails.bind(router)}:{}),
        evidence:(sourceId:string,raw:unknown)=>router.evidence!(sourceId,raw,{record:false})}:router;
      const plan=await planApproachTerminals(graph,outlines,planning,options.only,{wayDistance:options.computed===true||!options.apply,measureOnly:options.apply});
      // Automatic routes and boundary cuts are suggestions in a preview only.
      // The background pass can still measure a parking's distance to the road.
      const computed=!options.apply?await planComputedApproaches(graph,outlines,planning,options.only):
        {changed:new Map<string,RecordState>(),created:new Set<string>(),entries:[],deferred:[]};
      for(const [id,next] of computed.changed)plan.changed.set(id,next);for(const id of computed.created)plan.created.add(id);
      plan.deferred.push(...computed.deferred);plan.computed=computed.entries;
      if(!options.apply||!plan.changed.size)return {plan,through,mutationId:null,stale:false};
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const current=await this.loadGraph(client);
      const read=new Set<string>();
      for(const id of plan.changed.keys()){const state=graph.get(id);read.add(id);
        if(state?.record.kind==='APPROACH'){if(state.record.sectorId)read.add(state.record.sectorId);for(const s of state.record.segmentIds)read.add(s);}}
      for(const entry of computed.entries)if(computed.changed.has(entry.approachId)){read.add(entry.sectorId);if(entry.parkingId)read.add(entry.parkingId);}
      const moved=[...read].some(id=>graph.get(id)?.record.revision!==current.get(id)?.record.revision);
      const outlineNow=new Map((await client.query<{record_id:string;shape_sha256:string}>('SELECT record_id,shape_sha256 FROM climbing.outline_shapes WHERE scope=$1 AND record_id=ANY($2::text[])',
        [outlineScopeKey(REPLICA_OUTLINE_SCOPE),[...read]])).rows.map(row=>[row.record_id,row.shape_sha256]));
      if(moved||[...read].some(id=>outlines.has(id)&&outlines.get(id)!.sha256!==outlineNow.get(id))){await client.query('ROLLBACK');return {plan,through,mutationId:null,stale:true};}
      const mutationId=randomUUID(),actor={id:APPROACH_TERMINAL_ACTOR,decisionId:APPROACH_TERMINAL_DECISION};
      const changed=new Map(plan.changed),adopted=new Map([...plan.created].map(id=>[id,id] as [string,string]));
      await this.persistGraph(client,actor,mutationId,current,changed,adopted,'EDIT');
      await refreshImportFindings(client,new Map([...current,...changed]));
      const request={operation:'APPROACH_TERMINALS',through,records:[...plan.changed.keys()].sort()};
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
        [actor.id,mutationId,canonicalHash(request),JSON.stringify({mutationId,changed:request.records.length,entries:plan.entries.filter(e=>e.changed)}),JSON.stringify(request)]);
      await client.query('COMMIT');
      return {plan,through,mutationId,stale:false};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  /** One approach-derivations pass (see approach-derivations): metrics and each sector's preferred approach. The same
   * read-only snapshot and optimistic write boundary as the terminal pass; a sector's decision depends on all its
   * approaches, so any of them (or the sector) moving makes the plan stale. Preview (apply=false) writes nothing; the
   * terrain is only read. */
  approachDerivations(terrain:TerrainSampler|undefined,options:{apply:boolean;only?:ReadonlySet<string>}={apply:false}){
    return this.serialPass(()=>this.approachDerivationsNow(terrain,options));
  }
  private async approachDerivationsNow(terrain:TerrainSampler|undefined,options:{apply:boolean;only?:ReadonlySet<string>}):
    Promise<{plan:DerivationPlan;through:string;mutationId:string|null;stale:boolean}>{
    const client=await this.pool.connect();let graph:Map<string,RecordState>,through:string;
    try{
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='30s'");
      graph=await this.loadGraph(client);
      through=(await client.query('SELECT coalesce(max(sequence),0)::text through FROM climbing.changes')).rows[0].through;
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);client.release();throw error;}
    try{
      const plan=await planApproachDerivations(graph,terrain,options.only);
      if(!options.apply||!plan.changed.size)return {plan,through,mutationId:null,stale:false};
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const current=await this.loadGraph(client);
      const sectors=new Set([...plan.changed.values()].map(s=>s.record.sectorId).filter((id):id is string=>Boolean(id))),read=new Set<string>(sectors);
      for(const state of graph.values()){const r=state.record;
        if(r.kind==='APPROACH'&&r.sectorId&&sectors.has(r.sectorId)){read.add(r.id);if(r.parkingId)read.add(r.parkingId);for(const id of r.segmentIds)read.add(id);}}
      for(const state of current.values())if(state.record.kind==='APPROACH'&&state.record.sectorId&&sectors.has(state.record.sectorId))read.add(state.record.id);
      if([...read].some(id=>graph.get(id)?.record.revision!==current.get(id)?.record.revision)){await client.query('ROLLBACK');return {plan,through,mutationId:null,stale:true};}
      const mutationId=randomUUID(),actor={id:APPROACH_DERIVATIONS_ACTOR,decisionId:APPROACH_DERIVATIONS_DECISION};
      await this.persistGraph(client,actor,mutationId,current,new Map(plan.changed),new Map(),'EDIT');
      const request={operation:'APPROACH_DERIVATIONS',through,records:[...plan.changed.keys()].sort()};
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
        [actor.id,mutationId,canonicalHash(request),JSON.stringify({mutationId,changed:request.records.length,entries:plan.entries.filter(e=>e.changed)}),JSON.stringify(request)]);
      await client.query('COMMIT');
      return {plan,through,mutationId,stale:false};
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
  private async loadGraph(client:PoolClient):Promise<Map<string,RecordState>>{
    const bound=(await client.query('SELECT count(*)::int count,coalesce(sum(pg_column_size(state)),0)::text bytes FROM climbing.records')).rows[0];
    if(bound.count>50000||Number(bound.bytes)>64*1024*1024)throw Error('Climbing graph exceeds its transaction bound');
    const rows=(await client.query('SELECT state FROM climbing.records ORDER BY id')).rows;
    return new Map(rows.map(row=>{const state=RecordStateSchema.parse(row.state);return [state.record.id,state];}));
  }
  private async normalizeAliases(client:PoolClient,state:RecordState):Promise<RecordState>{
    const references=new Set<string>();
    for(const fields of [state.record,state.corrections,...(state.derivations?[state.derivations]:[]),...state.contributions.map(c=>c.fields),...(state.priorEditions??[]).map(c=>c.fields)]){
      for(const id of [...ropedReferences(fields),...characteristicReferences(fields),fields.parentId,fields.sectorId,fields.parkingId,...fields.sectorIds??[],...fields.segmentIds??[],
        ...fields.media?.flatMap(m=>[...m.problemIds,...m.presentation?.routes.map(r=>r.problemId)??[]])??[]])if(id)references.add(id);
    }
    const aliases=(await client.query('SELECT alias,record_id FROM climbing.aliases WHERE alias=ANY($1::text[]) AND alias<>record_id',[[...references]])).rows;
    for(const row of aliases)state=replaceRecordReferences(state,row.alias as string,row.record_id as string);
    return state;
  }
  private async authorizeWrite(client:PoolClient,actor:CoreActor,records:readonly ClimbingRecord[],created:ReadonlySet<string>=new Set()){
    if(!actor.scope)return; // Authenticated source producers use their separate approval boundary.
    if(!(await client.query('SELECT active FROM climbing.contract_activation WHERE version=2')).rows[0]?.active)
      throw new CoreUnavailable('Coordinated contract migration is not yet active');
    if(records.some(record=>record.media.some(media=>media.visibility&&!actor.scope!.includes(media.visibility))))
      throw new CoreUnavailable('Record unavailable');
    const ids=[...new Set(records.flatMap(record=>[...ropedReferences(record),...characteristicReferences(record),record.id,record.parentId,record.sectorId,record.parkingId,
      ...record.sectorIds,...record.segmentIds,...record.media.flatMap(media=>media.problemIds)]).filter((id):id is string=>Boolean(id)&&!created.has(id!)))];
    const readable=new Set((await client.query(`SELECT wanted.id FROM unnest($2::text[]) wanted(id) WHERE
      coalesce((SELECT record_id FROM climbing.aliases WHERE alias=wanted.id),wanted.id)
      IN(SELECT id FROM climbing.editor_readable_ids($1::text[]))`,[actor.scope,ids])).rows.map(row=>row.id));
    if(ids.some(id=>!readable.has(id)))throw new CoreUnavailable('Record unavailable');
  }
  private async mutate(actor:CoreActor,mutationId:string,request:unknown,
    action:(client:PoolClient)=>Promise<{state:RecordState;operation:string;aliases:string[];unchanged?:boolean;evidence?:unknown}>):Promise<CoreReceipt>{
    const client=await this.pool.connect(),sha=digest(request);
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      // Serializes relationship changes and alias adoption, including first writes.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const previous=(await client.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,mutationId])).rows[0];
      if(previous){if(previous.request_sha256!==sha)throw new CoreConflict('DELIVERY_CONFLICT','The mutation identity already describes another request');
        await this.authorizeWrite(client,actor,[previous.response.record]);
        await client.query('COMMIT');return {...previous.response,replayed:true} as CoreReceipt;}
      const result=await action(client),{operation,aliases,unchanged}=result;
      const state=await this.normalizeAliases(client,result.state),record=state.record;
      await this.authorizeWrite(client,actor,[record],new Set(operation==='CREATE'?[record.id]:[]));
      const current=await this.loadGraph(client);
      const changed=new Map<string,RecordState>(unchanged?[]:[[record.id,state]]),adopted=new Map<string,string>();
      for(const alias of new Set([record.id,...aliases])){
        RecordIdSchema.parse(alias);
        const owner=(await client.query('SELECT record_id FROM climbing.aliases WHERE alias=$1 UNION SELECT id record_id FROM climbing.records WHERE id=$1',[alias])).rows;
        if(owner.some(row=>row.record_id!==record.id))throw new CoreConflict('DELIVERY_CONFLICT','An existing identity belongs to another record');
        if(!(await client.query('SELECT 1 FROM climbing.aliases WHERE alias=$1',[alias])).rowCount)adopted.set(alias,record.id);
      }
      await this.persistGraph(client,actor,mutationId,current,changed,adopted,operation);
      const sequence=(await client.query('SELECT max(sequence)::text sequence FROM climbing.changes')).rows[0].sequence as string;
      const response={record:changed.get(record.id)?.record??record,sequence,replayed:Boolean(unchanged)};
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,authorization_decisions,provider_evidence) VALUES($1,$2,$3,$4,$5,$6)',
        [actor.id,mutationId,sha,JSON.stringify(response),JSON.stringify(actor.authorizations??[]),result.evidence?JSON.stringify(result.evidence):null]);
      await client.query('COMMIT');return response;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
}
import {identityMatches} from '../../../dist/climbing/identity-policy.js';
