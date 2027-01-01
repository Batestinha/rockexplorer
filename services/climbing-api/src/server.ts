import {ClimbObsoleteRefusal} from './obsolete-records.js';
import {EditorCommandV2Schema} from '../../../dist/climbing/record-state.js';
import {isClimb} from '../../../dist/climbing/roped-model.js';
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {ByteBudgetCache,RESPONSE_CACHE_BYTES,RESPONSE_CACHE_ENTRY_BYTES} from './byte-cache.js';
import Fastify,{type FastifyReply,type FastifyRequest} from 'fastify';
import {z,ZodError} from 'zod';
import {ClimbingCredentialSchema,type ClimbingPermission} from '@topomare/climbing-authorization';
import {ClimbingRecordSchema,RecordIdSchema} from '../../../dist/climbing/model.js';
import {ClimbingExplorerBoundError} from '../../../dist/climbing/explorer.js';
/** The whole editor workspace in one answer (2.17.1). It passed 30 MiB on 2026-12-25 (33.9 MB: 4 648 places, 7 570
 * problems, 2 508 roped climbs, 1 190 access records) and RockDev's work feed, offline packages and approach network
 * answered 413. The client reads up to 48 MiB; RockDev's API parses it in a 512 MiB heap, so this bound is a stop
 * sign, not room to grow into: the workspace has to be handed over in pages before the catalogue reaches it. */
export const EDITOR_WORKSPACE_BYTES=44*1024*1024;
import {explorerPage,explorerSnapshot,explorerExportPage} from '../../../dist/climbing/explorer-districts.js';
import {EditSchema,ObserveSchema,MergeSchema,ClimbingCommandBatchSchema,CoreConflict,canonicalValue} from '../../../dist/climbing/record-state.js';
import {ClimbingStore,CoreUnavailable} from './store.js';
import {AuthorizationFailure,type AuthorizationProvider} from './authorization.js';
import type {SourceIntake} from './source-intake.js';
import type {ClimbLedger} from './climb-ledger.js';
import {ClimbRulesRefusal} from '../../../dist/climbing/climb-delivery.js';
import {FacilityRulesRefusal} from '../../../dist/climbing/facility-contribution.js';
import {FacilityLedgerConflict,type FacilityLedger} from './facility-ledger.js';
import {SourceAuthorizationFailure} from './source-authorization.js';
import {SourceProofFailure} from './source-proof.js';
import {SourceLedgerConflict} from './source-ledger.js';
import {createPermissions,editPermissions,placeCommandPermissions,positionPermissions} from './editor-policy.js';
import {MediaAttachSchema} from '../../../dist/climbing/media.js';
import {FieldEditSchema,fieldValue} from '../../../dist/climbing/fields.js';
import type {MediaProofProvider} from './media-proof.js';
import {ClimbingEditorBrowseIndex,ClimbingEditorBrowseQuerySchema,EditorBrowseCursorError} from '../../../dist/climbing/editor-browse.js';
import {ClimbingEditorPlacesIndex,ClimbingEditorPlacesQuerySchema,editorWorkspacePages,EDITOR_WORKSPACE_PAGE_BYTES} from '../../../dist/climbing/editor-places.js';
import {GroupingPreviewRequestSchema,GroupingApplySchema} from '../../../dist/climbing/grouping.js';
import {placeCreationRecord} from '../../../dist/climbing/place-command.js';
import {AccessCommandSchema} from '../../../dist/climbing/access-command.js';
import {RockdevSharedApproachError} from '../../../dist/climbing/access-errors.js';
import {SourceIdParamSchema} from './corrected-positions.js';
import {ApproachNetworkUnavailable,type ImportApproachNetwork} from './approach-network-client.js';
import {CommunityVoteEventV1Schema,ConsensusHistoryEventV1Schema} from '../../../dist/climbing/ratings.js';

export const ClientsSchema=z.array(z.object({id:z.enum(['rockdev','rockdb']),tokenSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict())
  .min(1).max(2).refine(values=>new Set(values.map(v=>v.id)).size===values.length&&new Set(values.map(v=>v.tokenSha256)).size===values.length);
export type CoreStore=Pick<ClimbingStore,'record'|'page'|'changes'|'create'|'edit'|'field'|'observe'|'attachMedia'|'merge'|'batch'|'access'|'explorer'|'evidence'|'replica'|'groupingPolicy'|'previewGrouping'|'applyGrouping'|'parentCandidates'|'sourceReview'|'sharing'|'correctedPositions'|'importFindings'|'assemblySnapshot'|'importSummary'|'reviewReceipts'>&Partial<Pick<ClimbingStore,'assemblySnapshotTag'|'assemblySnapshotTagged'>>;
export const MaintenanceClientsSchema=z.array(z.object({id:z.enum(['rockdev-cache','rockdb-community']),tokenSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict())
  .min(1).max(2).refine(values=>new Set(values.map(v=>v.id)).size===values.length&&new Set(values.map(v=>v.tokenSha256)).size===values.length);
export const ProducerClientsSchema=z.array(z.object({id:z.enum(['rockingest','rockdev']),tokenSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict())
  .min(1).max(2).refine(values=>new Set(values.map(v=>v.id)).size===values.length&&new Set(values.map(v=>v.tokenSha256)).size===values.length);
const digest=(value:unknown)=>createHash('sha256').update(canonicalValue(value)).digest('hex');
const Params=z.object({id:RecordIdSchema}).strict();
const IncludeArchived=z.enum(['true','false']).default('false').transform(value=>value==='true');

export function createClimbingServer(input:{store:CoreStore;authorization:AuthorizationProvider;
  clients:z.infer<typeof ClientsSchema>;discoveryOrigins?:Pick<ClimbingStore,'discoveryOrigins'>;ready?:()=>Promise<void>;tls?:{key:string;cert:string};
  maintenanceClients?:z.infer<typeof MaintenanceClientsSchema>;
  communityVotes?:Pick<ClimbingStore,'communityVote'|'consensusHistory'>;
  mediaProof?:MediaProofProvider;
  climbIntake?:Pick<ClimbLedger,'receive'|'receipt'>&Partial<Pick<ClimbLedger,'stagePage'|'commitPages'|'capabilities'|'documentaryCapability'>>;
  approachEvidence?:Pick<ImportApproachNetwork,'evidence'>;
  /** Rockingest-fed climbing facilities (rocksuite.facility-contribution.v1). */
  facilityIntake?:Pick<FacilityLedger,'receive'|'receipt'|'snapshot'>;
  /** Producer announcements (rocksuite.climb-obsolete.v1). Absent while obsolete records are off: the route answers 503. */
  climbObsolete?:Pick<ClimbingStore,'climbObsoleteNotice'>;
  /** The byte budget every serialized-response cache shares (byte-cache.ts); main passes one so it can log its size. */
  responseCache?:ByteBudgetCache;
  sourceIntake?:{clients:z.infer<typeof ProducerClientsSchema>;service:Pick<SourceIntake,'receive'>}}){
  const clients=ClientsSchema.parse(input.clients);
  const responses=input.responseCache??new ByteBudgetCache(RESPONSE_CACHE_BYTES,RESPONSE_CACHE_ENTRY_BYTES);
  let snapshotBuilds:Promise<unknown>=Promise.resolve();
  const producers=input.sourceIntake?ProducerClientsSchema.parse(input.sourceIntake.clients):[];
  const maintenance=input.maintenanceClients?MaintenanceClientsSchema.parse(input.maintenanceClients):[];
  if(maintenance.some(m=>[...clients,...producers].some(c=>c.tokenSha256===m.tokenSha256)))throw Error('Maintenance credentials must be distinct');
  if(producers.some(producer=>clients.some(client=>client.tokenSha256===producer.tokenSha256)))throw Error('Producer and application credentials must differ');
  // A socket inactivity timer must not discard the acknowledgement while an
  // owner transaction is still running. Request bodies and SQL remain bounded.
  const server=Fastify({logger:{redact:['req.headers.authorization','req.headers.cookie','req.headers.x-topomare-climbing-credential']},
    bodyLimit:2*1024*1024,routerOptions:{maxParamLength:8192},requestTimeout:30000,connectionTimeout:0,trustProxy:false,...(input.tls?{https:input.tls}:{})});
  const service=(request:FastifyRequest)=>{
    const header=request.headers.authorization;
    if(request.headers.cookie||typeof header!=='string'||!/^Bearer [A-Za-z0-9_-]{43}$/u.test(header))throw new AuthorizationFailure(401);
    const actual=createHash('sha256').update(header.slice(7)).digest();
    const client=clients.find(c=>timingSafeEqual(actual,Buffer.from(c.tokenSha256,'hex')));
    if(!client)throw new AuthorizationFailure(401);return client.id;
  };
  const authorize=async(request:FastifyRequest,permission?:ClimbingPermission)=>{
    const caller=service(request),application=caller==='rockdev'?'rockdev':'catalog';
    if(caller==='rockdb'&&request.method!=='GET')throw new AuthorizationFailure(403);
    const raw=request.headers['x-topomare-climbing-credential'];
    if(typeof raw!=='string'||raw.length>32768||!/^[-_a-zA-Z0-9]+$/u.test(raw))throw new AuthorizationFailure(401);
    let credential;
    try{credential=ClimbingCredentialSchema.parse(JSON.parse(Buffer.from(raw,'base64url').toString('utf8')));}
    catch{throw new AuthorizationFailure(401);}
    const decision=await input.authorization.authorize({application,credential,
      method:request.method as 'GET'|'POST'|'PATCH',path:request.url,
      permission:permission??(application==='rockdev'?'rockdev.view':'catalog.view'),bodySha256:digest(request.body??null)});
    return {application,actor:{id:decision.actor.id,decisionId:decision.evidence.decisionId,scope:decision.visibilities,
      authorizations:[{permission:permission??(application==='rockdev'?'rockdev.view':'catalog.view'),decisionId:decision.evidence.decisionId}]},visibilities:decision.visibilities};
  };
  const permissions=async(request:FastifyRequest,auth:Awaited<ReturnType<typeof authorize>>,required:readonly ClimbingPermission[])=>{
    for(const permission of new Set(required)){
      const decision=await authorize(request,permission);
      if(decision.actor.id!==auth.actor.id||canonicalValue([...decision.visibilities].sort())!==canonicalValue([...auth.visibilities].sort()))
        throw new AuthorizationFailure(503);
      auth.actor.decisionId=decision.actor.decisionId;
      auth.actor.authorizations.push(...decision.actor.authorizations);
    }
  };
  server.get('/v1/climbing/import-summary',async request=>{
    await authorize(request);
    const query=z.object({sourceId:z.string().uuid().optional()}).strict().parse(request.query);
    return input.store.importSummary(query.sourceId??null);
  });
  server.addHook('onRequest',async(_request,reply)=>{reply.header('cache-control','no-store');});
  server.setErrorHandler((error,_request,reply)=>{
    if((error as {code?:string}).code==='FST_ERR_CTP_BODY_TOO_LARGE')return reply.code(413).send({error:'request_body_too_large'});
    if(error instanceof AuthorizationFailure)return reply.code(error.status).send({error:'authorization_required'});
    if(error instanceof CoreUnavailable)return reply.code(404).send({error:'record_unavailable'});
    // The reason names the rule that refused it, so a producer can act on it.
    // One log line per conflict (2.8.4): the 409s of 2026-11-21 left no owner log line, only the producer saw why. The
    // message names records and rules, never private values (it is the response body too).
    if(error instanceof CoreConflict){
      _request.log.warn({event:'climbing-conflict',code:error.code,message:error.message.slice(0,300),route:_request.routeOptions?.url},'climbing conflict');
      return reply.code(409).send({error:error.code,message:error.message});
    }
    if(error instanceof RockdevSharedApproachError)return reply.code(['revision_conflict','missing_owner_context','idempotency_conflict','no_change'].includes(error.code)?409:
      ['resource_not_found','resource_unavailable'].includes(error.code)?404:422).send({error:error.code});
    if(error instanceof EditorBrowseCursorError)return reply.code(409).send({error:'browse_changed'});
    if(error instanceof ClimbingExplorerBoundError)return reply.code(413).send({error:'snapshot_too_large'});
    if(error instanceof SourceAuthorizationFailure)return reply.code(error.status).send({error:'source_approval_unavailable'});
    if(error instanceof SourceProofFailure){
      // One line per unverifiable delivery (2.8.8a): the 503s of 2026-11-21 07:48 left no owner log line, so nobody could
      // tell which check failed. The reason names the check only; the body stays the stable source_evidence_unavailable.
      _request.log.warn({event:'climbing-evidence-unavailable',status:error.status,reason:error.reason??'unspecified',route:_request.routeOptions?.url},'climbing evidence unavailable');
      return reply.code(error.status).send({error:'source_evidence_unavailable'});
    }
    if(error instanceof ApproachNetworkUnavailable)return reply.code(error.status).send({error:error.code});
    // A delivery rule refused the climb. The body is a stable contract: {error, reason} naming the rule.
    if(error instanceof ClimbRulesRefusal){
      // One line per refused delivery rule (2.10.0): two 11-21 refusals (climb_rock_kind_mismatch) left no owner log line,
      // since only refuseDelivery logged. The body stays the stable {error, reason}.
      _request.log.warn({event:'climbing-rules-refused',reason:error.reason,route:_request.routeOptions?.url},'climbing rules refused');
      return reply.code(422).send({error:'climb_rules_refused',reason:error.reason});
    }
    // A facility rule refused the venue: {error, reason} is a stable contract, logged once like other refusals.
    if(error instanceof FacilityRulesRefusal){
      console.error(JSON.stringify({event:'climbing-facility-delivery-refused',code:'facility_rules_refused',status:422,reason:error.reason}));
      return reply.code(422).send({error:'facility_rules_refused',reason:error.reason});
    }
    if(error instanceof ClimbObsoleteRefusal)return reply.code(error.status).send({error:error.code,...(Object.keys(error.detail).length?{detail:error.detail}:{})});
    if(error instanceof FacilityLedgerConflict){
      console.error(JSON.stringify({event:'climbing-facility-delivery-refused',code:error.code,status:error.status,...error.detail}));
      return reply.code(error.status).send({error:error.code,detail:error.detail});
    }
    if(error instanceof SourceLedgerConflict){
      // One line per refused delivery: which fact, and the revision it expected against the one the owner holds.
      console.error(JSON.stringify({event:'climbing-source-delivery-refused',code:error.code,status:error.status,...error.detail}));
      return reply.code(error.status).send({error:error.code,...(error.detail?{detail:error.detail}:{})});
    }
    if(error instanceof ZodError)return reply.code(400).send({error:'invalid_climbing_request'});
    // Database errors and private record values never become an API error body. The log keeps the kind of failure
    // (class, PostgreSQL code, the start of its message, where it was thrown) so an operator can find it.
    const failure=error as {name?:unknown;code?:unknown;message?:unknown;stack?:unknown};
    _request.log.error({failure:{name:String(failure?.name??'Error'),code:typeof failure?.code==='string'?failure.code:undefined,
      message:String(failure?.message??'').slice(0,240),at:String(failure?.stack??'').split('\n').slice(1,4).map(line=>line.trim())}},
      'climbing operation failed');
    return reply.code(500).send({error:'climbing_operation_failed'});
  });
  server.get('/health/live',async()=>({status:'ok',service:'rockexplorer-climbing'}));
  server.get('/health/ready',async(_request,reply)=>{
    try{await input.ready?.();return {status:'ok',service:'rockexplorer-climbing'};}
    catch{return reply.code(503).send({status:'unavailable'});}
  });
  for(const version of [1,2] as const)if(maintenance.length)server.get(`/internal/v${version}/climbing/replica`,async request=>{
    const header=request.headers.authorization;
    if(request.headers.cookie||request.headers['x-topomare-climbing-credential']||typeof header!=='string'||!/^Bearer [A-Za-z0-9_-]{43}$/u.test(header))
      throw new AuthorizationFailure(401);
    const sha=createHash('sha256').update(header.slice(7)).digest(),caller=maintenance.find(c=>timingSafeEqual(sha,Buffer.from(c.tokenSha256,'hex')));
    if(!caller)throw new AuthorizationFailure(401);
    if(version===2&&caller.id!=='rockdb-community')throw new AuthorizationFailure(403);
    const q=z.object({after:z.string().regex(/^\d{1,19}$/u).default('0'),limit:z.coerce.number().int().min(1).max(250).default(100)}).strict().parse(request.query);
    return version===1?input.store.replica(caller.id,q.after,q.limit):input.store.replica(caller.id,q.after,q.limit,2);
  });
  const rockdevMaintenance=(request:import('fastify').FastifyRequest)=>{
    const header=request.headers.authorization;
    if(request.headers.cookie||request.headers['x-topomare-climbing-credential']||typeof header!=='string'||!/^Bearer [A-Za-z0-9_-]{43}$/u.test(header))throw new AuthorizationFailure(401);
    const sha=createHash('sha256').update(header.slice(7)).digest(),caller=maintenance.find(c=>timingSafeEqual(sha,Buffer.from(c.tokenSha256,'hex')));
    if(!caller)throw new AuthorizationFailure(401);if(caller.id!=='rockdev-cache')throw new AuthorizationFailure(403);
  };
  server.post('/internal/v1/climbing/trail-sections',{bodyLimit:4*1024*1024},async request=>{
    rockdevMaintenance(request);
    return (input.store as CoreStore&Pick<ClimbingStore,'updateTrailSections'>).updateTrailSections(request.body);
  });
  server.post('/internal/v1/climbing/discovery-origins',async request=>{
    rockdevMaintenance(request);
    const store=input.discoveryOrigins??input.store as CoreStore&Pick<ClimbingStore,'discoveryOrigins'>;
    if(!store.discoveryOrigins)throw new AuthorizationFailure(503);
    return store.discoveryOrigins(request.body);
  });
  server.post('/internal/v1/climbing/community-votes',async request=>{
    const header=request.headers.authorization;
    if(request.headers.cookie||request.headers['x-topomare-climbing-credential']||typeof header!=='string'||!/^Bearer [A-Za-z0-9_-]{43}$/u.test(header))
      throw new AuthorizationFailure(401);
    const sha=createHash('sha256').update(header.slice(7)).digest();
    const caller=maintenance.find(c=>timingSafeEqual(sha,Buffer.from(c.tokenSha256,'hex')));
    if(!caller)throw new AuthorizationFailure(401);
    if(caller.id!=='rockdb-community')throw new AuthorizationFailure(403);
    const store=input.communityVotes??input.store as CoreStore&Pick<ClimbingStore,'communityVote'|'consensusHistory'>;
    if(!store.communityVote)throw new AuthorizationFailure(503);
    const event=z.union([CommunityVoteEventV1Schema,ConsensusHistoryEventV1Schema]).parse(request.body);
    const receipt=event.contract==='rocksuite.consensus-history.v1'?await store.consensusHistory(event):await store.communityVote(event);
    return {contract:'rocksuite.community-vote-receipt.v1',eventId:event.eventId,climbId:receipt.record.id,
      revision:receipt.record.revision,replayed:receipt.replayed};
  });
  const producerRequest=(producer:'rockingest'|'rockdev')=>async(request:FastifyRequest)=>{
    const header=request.headers.authorization;
    if(request.headers.cookie||request.headers['x-topomare-climbing-credential']||typeof header!=='string'||!/^Bearer [A-Za-z0-9_-]{43}$/u.test(header))
      throw new AuthorizationFailure(401);
    const expected=producers.find(client=>client.id===producer),actual=createHash('sha256').update(header.slice(7)).digest();
    if(!expected||!timingSafeEqual(actual,Buffer.from(expected.tokenSha256,'hex')))throw new AuthorizationFailure(401);
  };
  if(input.sourceIntake)for(const [path,producer,mode] of [
    ['/v1/catalog/reviewed-deliveries','rockdev','HUMAN'],
  // Five hundred approved facts with retained source citations can exceed the
  // ordinary 2 MiB command limit (Cabo da Roca: 3 MiB). Keep intake bounded.
  ] as const)server.post(path,{bodyLimit:8*1024*1024,onRequest:producerRequest(producer)},async request=>input.sourceIntake!.service.receive(producer,mode,request.body));
  for(const path of ['/v1/catalog/approved-deliveries','/v2/catalog/approved-deliveries','/v2/catalog/system-deliveries'])
    server.post(path,{onRequest:producerRequest('rockingest')},async(_request,reply)=>reply.code(410).send({error:'raw_fact_delivery_retired'}));
  if(input.climbIntake?.capabilities)server.get('/v1/climbing/climb-delivery-capabilities',{onRequest:producerRequest('rockingest')},
    async(_request,reply)=>reply.header('cache-control','no-store').send(input.climbIntake!.capabilities!()));
  if(input.climbIntake?.documentaryCapability)server.get('/v1/climbing/climb-delivery-documentary-capability',{
    onRequest:async(request,reply)=>{reply.header('cache-control','no-store');await producerRequest('rockingest')(request);}},
    async(request,reply)=>{z.object({}).strict().parse(request.query);
      return reply.send(input.climbIntake!.documentaryCapability!());});
  if(input.climbIntake)server.post('/v1/climbing/climb-deliveries',{bodyLimit:8*1024*1024,onRequest:producerRequest('rockingest')},
    async request=>input.climbIntake!.receive(request.body));
  if(input.climbIntake)server.get('/v1/climbing/climb-deliveries/:id/receipt',{onRequest:producerRequest('rockingest')},async(request,reply)=>{
    const {id}=z.object({id:z.string().uuid()}).strict().parse(request.params);
    const {payloadSha256}=z.object({payloadSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict().parse(request.query);
    const receipt=await input.climbIntake!.receipt(id,payloadSha256);
    return receipt??reply.code(404).send({error:'climb_receipt_unavailable'});
  });
  // Relayed by RockDB with the producer's credential like climb deliveries. Off until every reader accepts `obsolete`.
  if(input.climbIntake)server.post('/v1/climbing/climb-obsolete-notices',{bodyLimit:256*1024,onRequest:producerRequest('rockingest')},
    async(request,reply)=>input.climbObsolete?input.climbObsolete.climbObsoleteNotice(request.body):
      reply.code(503).send({error:'obsolete_records_disabled'}));
  if(input.climbIntake)server.get('/v1/climbing/sources/:sourceId/assembly-snapshot',{onRequest:producerRequest('rockingest')},async(request,reply)=>{
    const {sourceId}=z.object({sourceId:z.string().uuid()}).strict().parse(request.params);
    const store=input.store;if(!store.assemblySnapshotTag||!store.assemblySnapshotTagged)return store.assemblySnapshot(sourceId);
    // A snapshot is ~10 MB built from the whole graph (~2 s). Its tag names everything the body depends on (snapshot-tag.ts):
    // an unchanged tag is answered 304, or from the shared byte budget; only a new tag builds (a2, 2026-11-20).
    const started=performance.now(),tag=await store.assemblySnapshotTag(sourceId),etag=`"${tag}"`,key=`snapshot:${sourceId}:`;
    reply.header('etag',etag).header('cache-control','no-cache');
    const log=(fields:Record<string,unknown>)=>request.log.info({event:'climbing-assembly-snapshot',sourceId,ms:Math.round(performance.now()-started),...fields});
    const sent=String(request.headers['if-none-match']??'').split(',').map(value=>value.trim().replace(/^W\//u,''));
    if(sent.includes(etag)){log({outcome:'not-modified'});return reply.code(304).send();}
    let body=responses.get(key+tag);
    if(body!==undefined){log({outcome:'cached',bytes:Buffer.byteLength(body)});return json(reply,body);}
    // Single flight (2.8.4): each build loads the whole graph (~350 MiB for ~1.6 s), so builds run one at a time instead of
    // stacking; tag checks and cached answers stay concurrent. A request that waited answers from the cache when the build
    // ahead of it produced its tag.
    const queued=performance.now();let turnStarted=queued;
    const turn=snapshotBuilds.then(async()=>{turnStarted=performance.now();
      const ready=responses.get(key+tag);if(ready!==undefined)return {ready};
      const built=await store.assemblySnapshotTagged!(sourceId),serializing=performance.now(),value=JSON.stringify(built.value);
      responses.deletePrefix(key);responses.set(key+built.tag,value);
      return {built,value,serializeMs:Math.round(performance.now()-serializing)};
    });
    snapshotBuilds=turn.catch(()=>undefined);
    // waitedMs: time queued behind another build (2.8.5; 2.8.4 logged queue + build).
    const outcome=await turn,waitedMs=Math.round(turnStarted-queued);
    if('ready' in outcome){log({outcome:'cached',bytes:Buffer.byteLength(outcome.ready),waitedMs});return json(reply,outcome.ready);}
    const {built,serializeMs}=outcome;body=outcome.value;
    // One body per source (set inside the build turn): a newer one replaces the last.
    if(built.tag!==tag)reply.header('etag',`"${built.tag}"`);
    log({outcome:'built',bytes:Buffer.byteLength(body),...built.timings,serializeMs,waitedMs});
    return json(reply,body);
  });
  // One page of submit receipts. Separate from the assembly snapshot, which is the whole graph.
  if(input.climbIntake)server.get('/v1/climbing/review-receipts',{onRequest:producerRequest('rockingest')},async request=>{
    const query=z.object({
      after:z.string().datetime({offset:true}).optional(),
      afterRecord:z.string().min(1).max(240).optional(),
      afterRevision:z.coerce.number().int().positive().optional(),
      limit:z.coerce.number().int().min(1).max(50).optional(),
    }).strict().refine(value=>(value.after===undefined)===(value.afterRecord===undefined)&&(value.after===undefined)===(value.afterRevision===undefined)).parse(request.query);
    const cursor=query.after!==undefined&&query.afterRecord!==undefined&&query.afterRevision!==undefined
      ?{after:query.after,afterRecord:query.afterRecord,afterRevision:query.afterRevision}:{};
    return {contract:'rocksuite.review-receipts.v1' as const,
      receipts:await input.store.reviewReceipts({...cursor,...(query.limit!==undefined?{limit:query.limit}:{})})};
  });
  // Rockingest-fed venues, relayed by RockDB with the producer's credential like climb deliveries.
  if(input.facilityIntake){
    const facilities=input.facilityIntake;
    server.post('/v1/climbing/facility-deliveries',{bodyLimit:1024*1024,onRequest:producerRequest('rockingest')},async request=>facilities.receive(request.body));
    server.get('/v1/climbing/facility-deliveries/:id/receipt',{onRequest:producerRequest('rockingest')},async(request,reply)=>{
      const {id}=z.object({id:z.string().uuid()}).strict().parse(request.params);
      const {payloadSha256}=z.object({payloadSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict().parse(request.query);
      return await facilities.receipt(id,payloadSha256)??reply.code(404).send({error:'facility_receipt_unavailable'});
    });
    server.get('/v1/climbing/facility-snapshot',{onRequest:producerRequest('rockingest')},async request=>{
      z.object({}).strict().parse(request.query);return facilities.snapshot();
    });
  }
  if(input.climbIntake){
    const ledger=input.climbIntake;
    if(ledger.stagePage)server.post('/v1/climbing/climb-delivery-pages',{bodyLimit:384*1024,onRequest:producerRequest('rockingest')},async request=>ledger.stagePage!(request.body));
    if(ledger.commitPages)server.post('/v1/climbing/climb-delivery-commit',{bodyLimit:2048,onRequest:producerRequest('rockingest')},async request=>ledger.commitPages!(request.body));
  }
  let readingApproachEvidence=false;
  if(input.climbIntake)server.post('/v1/climbing/sources/:sourceId/approach-evidence',{bodyLimit:32768,onRequest:producerRequest('rockingest')},async(request,reply)=>{
    const {sourceId}=z.object({sourceId:z.string().uuid()}).strict().parse(request.params);
    reply.header('cache-control','private, no-store');
    if(!input.approachEvidence)return reply.code(503).send({error:'approach_evidence_unavailable'});
    if(readingApproachEvidence)return reply.header('retry-after','2').code(429).send({error:'approach_evidence_busy'});
    readingApproachEvidence=true;
    try{return await input.approachEvidence.evidence(sourceId,request.body);}finally{readingApproachEvidence=false;}
  });
  // The producer reads back the points people gave its records, so its next
  // drawing fit is anchored on them instead of contradicting them.
  if(input.sourceIntake)server.get('/v1/climbing/sources/:sourceId/corrected-positions',{onRequest:producerRequest('rockingest')},async request=>{
    const {sourceId}=z.object({sourceId:SourceIdParamSchema}).strict().parse(request.params);
    z.object({}).strict().parse(request.query);
    return {sourceId,positions:await input.store.correctedPositions(sourceId)};
  });
  // The producer reads what the owner found wanting in its own records, so it can read the source again for it.
  if(input.sourceIntake)server.get('/v1/climbing/sources/:sourceId/import-findings',{onRequest:producerRequest('rockingest')},async request=>{
    const {sourceId}=z.object({sourceId:SourceIdParamSchema}).strict().parse(request.params);
    const q=z.object({code:z.string().max(80).optional(),limit:z.string().max(5).optional()}).strict().parse(request.query);
    return input.store.importFindings({...q,sourceId},null);
  });
  server.get('/v1/climbing/records',async request=>{
    const auth=await authorize(request),q=z.object({after:z.string().max(512).default(''),limit:z.coerce.number().int().min(1).max(250).default(100),includeArchived:IncludeArchived}).strict().parse(request.query);
    if(q.includeArchived&&auth.application!=='rockdev')throw new AuthorizationFailure(403);
    return input.store.page(auth.visibilities,q.after,q.limit,q.includeArchived);
  });
  server.get('/v1/climbing/records/:id',async request=>{
    const auth=await authorize(request),{id}=Params.parse(request.params),q=z.object({includeArchived:IncludeArchived}).strict().parse(request.query);
    if(q.includeArchived&&auth.application!=='rockdev')throw new AuthorizationFailure(403);
    return input.store.record(id,auth.visibilities,q.includeArchived);
  });
  server.get('/v1/climbing/records/:id/evidence',async request=>{
    const auth=await authorize(request),{id}=Params.parse(request.params);return input.store.evidence(id,auth.visibilities);
  });
  server.get('/v1/climbing/changes',async request=>{
    const auth=await authorize(request),q=z.object({after:z.string().regex(/^\d{1,19}$/u).default('0'),limit:z.coerce.number().int().min(1).max(250).default(100)}).strict().parse(request.query);
    return input.store.changes(auth.visibilities,q.after,q.limit);
  });
  server.get('/v1/climbing/explorer',async request=>{
    const auth=await authorize(request);return explorerPage(await input.store.explorer(auth.visibilities),request.query);
  });
  server.get('/v1/climbing/editor/explorer',async request=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    return explorerPage(await input.store.explorer(auth.visibilities,'live'),request.query);
  });
  server.get('/v1/climbing/editor/browse',async request=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    const query=ClimbingEditorBrowseQuerySchema.parse(request.query);
    const index=await input.store.explorer(auth.visibilities,query.archive==='ACTIVE'?'live':true);
    return new ClimbingEditorBrowseIndex(index).page(query,digest);
  });
  // One places index per explorer snapshot, and the serialized pages and workspace it answers, so panning the editor
  // map or reopening the workspace does not rebuild or re-serialize what the same snapshot already gave. The bodies live
  // in the shared byte budget under the snapshot's token (a replaced snapshot's pages age out of it).
  const editorPlaces=new WeakMap<object,{index:ClimbingEditorPlacesIndex;token:string}>();
  const placesFor=(explorer:object)=>{let entry=editorPlaces.get(explorer);
    if(!entry){entry={index:new ClimbingEditorPlacesIndex(explorer as ConstructorParameters<typeof ClimbingEditorPlacesIndex>[0]),token:randomUUID()};editorPlaces.set(explorer,entry);}
    return entry;};
  const json=(reply:FastifyReply,body:string)=>reply.type('application/json; charset=utf-8').send(body);
  server.get('/v1/climbing/editor/places',async(request,reply)=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    const query=ClimbingEditorPlacesQuerySchema.parse(request.query);
    const places=placesFor(await input.store.explorer(auth.visibilities,query.archive==='ACTIVE'?'live':true)),key=`editor:${places.token}:${canonicalValue(query)}`;
    let body=responses.get(key);
    if(body===undefined){
      body=JSON.stringify(places.index.page(query,digest));
      if(Buffer.byteLength(body)>30*1024*1024)throw new ClimbingExplorerBoundError('Editor map page exceeds its bound');
      responses.set(key,body);
    }
    return json(reply,body);
  });
  server.get('/v1/climbing/editor/workspace',async(request,reply)=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    z.object({}).strict().parse(request.query);
    const places=placesFor(await input.store.explorer(auth.visibilities,true)),key=`workspace:${places.token}`;
    let body=responses.get(key);
    if(body===undefined){
      body=JSON.stringify(places.index.workspace());
      if(Buffer.byteLength(body)>EDITOR_WORKSPACE_BYTES)throw new ClimbingExplorerBoundError('Editor workspace exceeds its bound');
      responses.set(key,body);
    }
    return json(reply,body);
  });
  // The workspace in pages (2.18.0): the manifest names the caller's current snapshot, its pages are read one by one.
  // A snapshot's pages stay readable while they are in the byte budget, so a reader halfway through is not disturbed by
  // a newer snapshot; an older token whose pages are gone answers 409 and the reader starts again from the manifest.
  // A token is served only to the audience it was made for.
  const workspaceTokens=new Map<string,{scope:string;manifest:string;pages:number}>();
  const workspaceScope=(visibilities:readonly string[])=>digest([...new Set(visibilities)].sort()).slice(0,32);
  const pageKey=(token:string,page:number)=>`workspacepage:${token}:${page}`;
  const buildWorkspacePages=(places:{index:ClimbingEditorPlacesIndex;token:string},scope:string)=>{
    const workspace=places.index.workspace(),bodies=editorWorkspacePages(workspace,places.token);
    let bytes=0;
    bodies.forEach((body,page)=>{
      const size=Buffer.byteLength(body);bytes+=size;
      // One record cannot be split; a page far beyond its size is a record nobody should be handed.
      if(size>4*EDITOR_WORKSPACE_PAGE_BYTES)throw new ClimbingExplorerBoundError('Editor workspace page exceeds its bound');
      responses.set(pageKey(places.token,page),body);
    });
    const entry={scope,pages:bodies.length,manifest:JSON.stringify({schemaVersion:1,contract:'rockexplorer.editor-workspace-manifest.v1',
      token:places.token,scope,revision:workspace.revision,pages:bodies.length,
      counts:{places:workspace.places.length,access:workspace.access.length,ropedClimbs:workspace.ropedClimbs.length,problems:workspace.problems.length},bytes})};
    workspaceTokens.delete(places.token);workspaceTokens.set(places.token,entry);
    while(workspaceTokens.size>8){const oldest=workspaceTokens.keys().next().value!;workspaceTokens.delete(oldest);responses.deletePrefix(`workspacepage:${oldest}:`);}
    return {entry,bodies};
  };
  server.get('/v1/climbing/editor/workspace/manifest',async(request,reply)=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    z.object({}).strict().parse(request.query);
    const places=placesFor(await input.store.explorer(auth.visibilities,true)),scope=workspaceScope(auth.visibilities);
    const known=workspaceTokens.get(places.token);
    return json(reply,(known?.scope===scope?known:buildWorkspacePages(places,scope).entry).manifest);
  });
  server.get('/v1/climbing/editor/workspace/pages/:token/:page',async(request,reply)=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    const {token,page}=z.object({token:z.string().uuid(),page:z.coerce.number().int().min(0).max(4095)}).strict().parse(request.params);
    z.object({}).strict().parse(request.query);
    const scope=workspaceScope(auth.visibilities),known=workspaceTokens.get(token);
    // Unknown, or made for another audience: the same answer, so a token says nothing to who may not read it.
    if(!known||known.scope!==scope||page>=known.pages)return reply.code(409).send({error:'workspace_changed'});
    const body=responses.get(pageKey(token,page));
    if(body!==undefined)return json(reply,body);
    // The byte budget let the page go. The caller's current snapshot is made again; an older one is gone for good.
    const places=placesFor(await input.store.explorer(auth.visibilities,true));
    if(places.token!==token)return reply.code(409).send({error:'workspace_changed'});
    return json(reply,buildWorkspacePages(places,scope).bodies[page]!);
  });
  server.get('/v1/climbing/editor/sharing/:id',async request=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    return input.store.sharing(Params.parse(request.params).id,auth.visibilities);
  });
  server.get('/v1/climbing/editor/place-list',async request=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    const query=ClimbingEditorPlacesQuerySchema.parse(request.query);
    return placesFor(await input.store.explorer(auth.visibilities,query.archive==='ACTIVE'?'live':true)).index.list(query,digest);
  });
  server.get('/v1/climbing/editor/place',async request=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    const {id}=z.object({id:RecordIdSchema}).strict().parse(request.query);
    const result=placesFor(await input.store.explorer(auth.visibilities,true)).index.detail(id);
    if(!result)throw new CoreUnavailable('Place unavailable');return result;
  });
  server.get('/v1/climbing/editor/parent-candidates',async request=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    return input.store.parentCandidates(auth.visibilities,request.query);
  });
  // What imports still lack before they show beyond the editor, so a person can complete them.
  server.get('/v1/climbing/editor/import-findings',async request=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    return input.store.importFindings(request.query,auth.visibilities);
  });
  server.get('/v1/climbing/editor/source',async request=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    const {id}=z.object({id:RecordIdSchema}).strict().parse(request.query);return input.store.sourceReview(id,auth.visibilities);
  });
  server.get('/v1/climbing/media/:sha256',async request=>{
    const auth=await authorize(request),{sha256}=z.object({sha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict().parse(request.params);
    const media=(await input.store.explorer(auth.visibilities)).media(sha256);
    if(!media)throw new CoreUnavailable('Media unavailable');return media;
  });
  server.get('/v1/climbing/explorer/detail',async request=>{
    const auth=await authorize(request),{id}=z.object({id:RecordIdSchema}).strict().parse(request.query);
    // The detail uses the same projection as the calling application's map, including an editor's pending updates.
    const index=await input.store.explorer(auth.visibilities,auth.application==='rockdev'?'live':false);
    const item=index.item(id);if(!item)throw new CoreUnavailable('Record unavailable');return item;
  });
  server.get('/v1/climbing/explorer/snapshot',async request=>{
    const auth=await authorize(request),snapshot=await explorerSnapshot(await input.store.explorer(auth.visibilities),request.query);
    if(Buffer.byteLength(JSON.stringify(snapshot))>30*1024*1024)throw new ClimbingExplorerBoundError('Explorer snapshot exceeds its bound');
    return snapshot;
  });
  server.get('/v1/climbing/explorer/aliases',async request=>{
    const auth=await authorize(request),{id}=z.object({id:RecordIdSchema}).strict().parse(request.query);
    const index=await input.store.explorer(auth.visibilities),canonical=index.resolve(id);
    if(!canonical)throw new CoreUnavailable('Record unavailable');return {id:canonical,aliases:index.aliasesFor(id)};
  });
  server.get('/v1/climbing/explorer/export',async request=>{
    const auth=await authorize(request),page=await explorerExportPage(await input.store.explorer(auth.visibilities),request.query);
    if(Buffer.byteLength(JSON.stringify(page))>30*1024*1024)throw new ClimbingExplorerBoundError('Explorer export page exceeds its bound');
    return page;
  });
  server.get('/v1/climbing/explorer/resolve',async request=>{
    const auth=await authorize(request),q=z.object({ids:z.string().max(16000)}).strict().parse(request.query);
    let raw:unknown;try{raw=JSON.parse(q.ids);}catch{throw new ZodError([]);}
    const ids=z.array(RecordIdSchema).min(1).max(40).parse(raw),index=await input.store.explorer(auth.visibilities);
    return {revision:index.revision,items:ids.map(id=>({id,record:index.item(id)}))};
  });
  server.post('/v1/climbing/records',async request=>{
    // Authentication precedes payload validation and any database observation.
    const auth=await authorize(request);
    const body=z.object({mutationId:z.string().uuid(),record:ClimbingRecordSchema}).strict().parse(request.body);
    await permissions(request,auth,createPermissions(body.record));
    return input.store.create(auth.actor,body.mutationId,body.record);
  });
  server.patch('/v1/climbing/records/:id',async request=>{
    const auth=await authorize(request),{id}=Params.parse(request.params),edit=EditSchema.parse(request.body);
    // Resolve visibility before editing; the store binds revisions to the
    // canonical identity retained with the draft.
    const before=await input.store.record(id,auth.visibilities,true,'AUTHORIZATION');
    await permissions(request,auth,editPermissions(before,edit));return input.store.edit(auth.actor,id,edit);
  });
  server.post('/v1/climbing/records/:id/observations',async request=>{
    const auth=await authorize(request,'rockdev.location.transition'),{id}=Params.parse(request.params),observation=ObserveSchema.parse(request.body);
    const before=await input.store.record(id,auth.visibilities,true,'AUTHORIZATION');
    if(observation.observation.position)await permissions(request,auth,positionPermissions(before,observation.observation.position));
    return input.store.observe(auth.actor,id,observation);
  });
  server.post('/v1/climbing/records/:id/fields',async request=>{
    const auth=await authorize(request),{id}=Params.parse(request.params),edit=FieldEditSchema.parse(request.body),
      before=await input.store.record(id,auth.visibilities,true,'AUTHORIZATION');
    fieldValue(before,edit);
    await permissions(request,auth,[isClimb(before.kind)?'rockdev.topo.draw':
      edit.field==='NAME'||edit.field==='CHARACTERISTIC'&&edit.key==='TIDE_DEPENDENT'?'rockdev.location.transition':'rockdev.curate']);
    return input.store.field(auth.actor,id,edit);
  });
  server.post('/v1/climbing/records/:id/media',async request=>{
    const auth=await authorize(request),{id}=Params.parse(request.params),media=MediaAttachSchema.parse(request.body);
    const before=await input.store.record(id,auth.visibilities,true,'AUTHORIZATION');
    await permissions(request,auth,[media.versionId?'rockdev.topo.draw':'rockdev.photo.add',
      ...(media.visibility!=='PRIVATE'||before.media.some(m=>m.assetId===media.assetId&&m.visibility!=='PRIVATE')?['rockdev.curate' as const]:[])]);
    if(!input.mediaProof)throw new SourceProofFailure();
    return input.store.attachMedia(auth.actor,id,media,()=>input.mediaProof!.verify(media));
  });
  server.post('/v1/climbing/merges',async request=>{
    const auth=await authorize(request,'rockdev.curate'),merge=MergeSchema.parse(request.body);
    await input.store.record(merge.sourceId,auth.visibilities,true,'AUTHORIZATION');await input.store.record(merge.targetId,auth.visibilities,true,'AUTHORIZATION');
    return input.store.merge(auth.actor,merge);
  });
  server.post('/v1/climbing/access/commands',async request=>{
    const auth=await authorize(request,'rockdev.curate');if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    return input.store.access(auth.actor,AccessCommandSchema.parse(request.body));
  });
  server.post('/v1/climbing/commands',async request=>{
    const auth=await authorize(request),batch=EditorCommandV2Schema.parse(request.body).command;
    const required:ClimbingPermission[]=[];
    for(const command of batch.commands){
      if(command.operation==='CREATE')required.push(...createPermissions(command.record));
      else if(command.operation==='CREATE_PLACE')required.push(...createPermissions(placeCreationRecord(command)));
      else{const before=await input.store.record(command.id,auth.visibilities,true,'AUTHORIZATION');
        if(command.operation==='EDIT')required.push(...editPermissions(before,command.edit));
        else if(command.operation==='PROBLEM_LIFECYCLE'||command.operation==='PHOTO_ORDER')required.push('rockdev.topo.draw');
        // Whoever may correct a value may confirm it (unverified readings, 032a79's review 2026-11-20).
        else if(command.operation==='CONFIRM')required.push('rockdev.curate');
        else if(command.operation==='ACCEPT_REVIEW')required.push('rockdev.review.accept');
        else if(command.operation==='OBSERVE'){required.push('rockdev.location.transition');
          if(command.observation.observation.position)required.push(...positionPermissions(before,command.observation.observation.position));}
        else required.push(...placeCommandPermissions(before,command));
      }
    }
    await permissions(request,auth,required);
    return input.store.batch(auth.actor,batch);
  });
  server.get('/v1/climbing/grouping-policy',async request=>{
    const auth=await authorize(request);if(auth.application!=='rockdev')throw new AuthorizationFailure(403);
    return input.store.groupingPolicy();
  });
  server.post('/v1/climbing/grouping-policy/preview',async request=>{
    const auth=await authorize(request,'rockdev.admin');
    return input.store.previewGrouping(auth.actor,GroupingPreviewRequestSchema.parse(request.body));
  });
  server.post('/v1/climbing/grouping-policy',async request=>{
    const auth=await authorize(request,'rockdev.admin');
    return input.store.applyGrouping(auth.actor,GroupingApplySchema.parse(request.body));
  });
  return server;
}
