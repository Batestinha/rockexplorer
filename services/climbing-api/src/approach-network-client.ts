import {createHash,randomUUID} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {z} from 'zod';
import type {SectorPolygon} from '../../../dist/map/approach-clip.js';
import {canonicalJson} from '../../../dist/map/canonical-json.js';
import {ApproachNetworkManifestSchema,ApproachNetworkShardSchema,approachNetworkShardsForAnchors,
  approachMetres,type ApproachCoordinate,type ApproachNetworkManifest,type ApproachNetworkShard,type ApproachSection} from '../../../dist/climbing/approach-network.js';
import {ApproachTrailRequestSchema,ApproachTrailProofSchema} from '../../../dist/climbing/approach-network.js';
import {boundedJson} from './source-proof.js';
import {isTrailEvidence} from '../../../dist/climbing/guide-access.js';
import {routeStubsAllowed} from './route-stubs-gate.js';
import {mappedApproachOutlineRoute} from '../../../dist/climbing/approach-terminal-routing.js';
import {ApproachEvidenceRequestSchema,ApproachEvidenceV2Schema,GeographyTraceReplySchema,GeographyRouteReplySchema,approachEvidenceRequestShards,
  VALHALLA_NO_MATCH_CODES,VALHALLA_NO_ROUTE_CODES,APPROACH_EVIDENCE_SHARD_BYTES,APPROACH_EVIDENCE_MAX_BYTES,routeStubsAcceptable,
  type ApproachEvidenceV2,type GeographyTraceReply,type GeographyRouteReply} from '../../../dist/climbing/approach-evidence.js';
import {DEFAULT_APPROACH_SNAP_RADIUS_METRES} from '../../../dist/climbing/approach-network.js';
import {MAXIMUM_FOLLOW_ANCHORS,nearestApproachEdge,prepareApproachNetwork,routeApproachLine,followApproachAnchors,ApproachSnapError,
  type ApproachNetworkBinding,type ApproachNetworkPrepared} from '../../../dist/climbing/approach-pathfinding.js';

const digest=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex');
const Id=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,239}$/u),Sha256=z.string().regex(/^[a-f0-9]{64}$/u);
/** A call to the geography service is bounded so a delivery holding the owner's write lock never waits long for trails. */
const CALL_TIMEOUT_MS=10_000;
const BindingReplySchema=z.object({releaseId:Id,manifestSha256:Sha256}).strict().nullable();
const ManifestReplySchema=z.object({manifest:z.unknown(),sha256:Sha256}).strict();

/** What the owner reads from the geography service's pinned approach network. */
const WalkingSelection=z.object({binding:BindingReplySchema,graphSha256:Sha256}).strict();
export interface ApproachNetworkSource{
  selection?(points:readonly ApproachCoordinate[]):Promise<z.infer<typeof WalkingSelection>>;
  /** Map-match one stretch on the pinned Valhalla pedestrian graph (approach evidence v2). */
  traceComparison?(coordinates:ApproachCoordinate[]):Promise<GeographyTraceReply>;
  /** A pedestrian route between two known endpoints on the same graph. */
  routeBetween?(from:ApproachCoordinate,to:ApproachCoordinate,options?:{stubs?:boolean}):Promise<GeographyRouteReply>;
  current(points?:readonly ApproachCoordinate[]):Promise<ApproachNetworkBinding|null>;
  manifest(releaseId:string):Promise<{manifest:unknown;sha256:string}>;
  shard(releaseId:string,shardId:string):Promise<Buffer>;
}
export class ApproachNetworkUnavailable extends Error{constructor(readonly code:string,readonly status:number){super(code);}}
/** The owner's ledger of issued approach evidence: a proof leaves the owner only once it is recorded. */
export interface ApproachEvidenceRecorder{record(proof:ApproachEvidenceV2):Promise<void>}

/** Read existing Rockdev paths through its existing provider credential; never read its database or
 * persist a second trail network. A failed or truncated read leaves the current approach unchanged. */
export class RockdevApproachTrails{
  private readonly origin:string;
  constructor(private readonly endpoint:{origin:string;token:string},private readonly request:typeof fetch=fetch){
    const url=new URL(endpoint.origin);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/'||
      endpoint.token.length<32||endpoint.token.length>4096||/[\s\x00-\x1f\x7f]/u.test(endpoint.token))throw Error('Invalid authored trail provider');
    this.origin=url.origin;
  }
  async near(point:ApproachCoordinate,trace?:ApproachCoordinate[]):Promise<ApproachSection[]>{
    const request=ApproachTrailRequestSchema.parse({requestId:randomUUID(),point,...(trace?{trace}:{})}),signal=AbortSignal.timeout(CALL_TIMEOUT_MS);
    const response=await this.request(this.origin+'/v1/providers/rockdb-explorer/approach-trails',{method:'POST',redirect:'error',signal,
      headers:{authorization:'Bearer '+this.endpoint.token,'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify(request)});
    const proof=ApproachTrailProofSchema.parse(await boundedJson(response,4*1024*1024,signal)),{proofSha256,...unsigned}=proof,
      issued=Date.parse(proof.issuedAt),expires=Date.parse(proof.expiresAt),now=Date.now();
    if(canonicalJson(proof.request)!==canonicalJson(request)||digest(canonicalJson(unsigned))!==proofSha256||
      issued>now+30_000||issued<now-120_000||expires<=now||expires<=issued||expires-issued>120_000)
      throw new ApproachNetworkUnavailable('authored_trail_proof_invalid',502);
    return proof.sections;
  }
}

/** The geography service's `network.current`, `network.manifest` and
 * `network.shard` RPC, called as Rockdev's API calls them: one private HTTPS
 * origin, the owner's own `climbing` provider credential, bounded reads and the
 * service's content digest checked on binary replies. */
export class GeographyApproachNetworkClient implements ApproachNetworkSource{
  private readonly origin:string;private readonly token:string;
  constructor(input:{origin:string;token:string},private readonly request:typeof fetch=fetch){
    const url=new URL(input.origin);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('The approach network needs a private HTTPS origin');
    if(!/^[A-Za-z0-9_-]{43,256}$/u.test(input.token))throw Error('Invalid approach network credential');
    this.origin=url.origin+'/';this.token=input.token;
  }
  private async call(operation:string,args:unknown[],limit:number):Promise<Buffer>{
    if(!/^network\.[a-zA-Z]{1,40}$/u.test(operation))throw Error('Invalid approach network operation');
    let response:Response;
    try{response=await this.request(new URL('v1/rpc/'+operation,this.origin),{method:'POST',headers:{authorization:'Bearer '+this.token,'content-type':'application/json'},
      body:JSON.stringify({args}),redirect:'error',signal:AbortSignal.timeout(CALL_TIMEOUT_MS)});}
    catch{throw new ApproachNetworkUnavailable('approach_network_unavailable',503);}
    if(!response.ok){await response.body?.cancel();throw new ApproachNetworkUnavailable('approach_network_unavailable',[400,401,403,404,409,422,429].includes(response.status)?response.status:503);}
    const declared=Number(response.headers.get('content-length'));
    if(Number.isFinite(declared)&&declared>limit){await response.body?.cancel();throw new ApproachNetworkUnavailable('approach_network_response_too_large',502);}
    const chunks:Uint8Array[]=[];let size=0;
    if(response.body){const reader=response.body.getReader();
      try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;
        if(size>limit)throw new ApproachNetworkUnavailable('approach_network_response_too_large',502);chunks.push(next.value);}}
      finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}}
    const bytes=Buffer.concat(chunks),sha=response.headers.get('x-content-sha256');
    if(sha&&digest(bytes)!==sha)throw new ApproachNetworkUnavailable('approach_network_response_integrity',502);
    return bytes;
  }
  async traceComparison(coordinates:ApproachCoordinate[]){return GeographyTraceReplySchema.parse(JSON.parse((await this.call('network.traceComparison',[coordinates],256*1024)).toString('utf8')));}
  async routeBetween(from:ApproachCoordinate,to:ApproachCoordinate,options:{stubs?:boolean}={}){return GeographyRouteReplySchema.parse(JSON.parse((await this.call('network.routeBetween',
    [[from,to],...(options.stubs?[{stubs:true}]:[])],4*1024**2)).toString('utf8')));}
  async selection(points:readonly ApproachCoordinate[]){
    // A national-only server cannot vouch for a regional graph. Fail closed during a partial rollout.
    return WalkingSelection.parse(JSON.parse((await this.call('network.current',[points,'walking-v1'],4096)).toString('utf8')));
  }
  async current(points:readonly ApproachCoordinate[]=[]){
    // Projection batches can exceed an RPC. Every chunk must select the same immutable release.
    let first:ApproachNetworkBinding|null=null;
    const deadline=Date.now()+CALL_TIMEOUT_MS;
    for(let i=0;i<Math.max(1,points.length);i+=2048){
      if(i&&Date.now()>deadline)throw new ApproachNetworkUnavailable('network_region_timeout',503);
      const args=points.length?[points.slice(i,i+2048)]:[];
      const next=BindingReplySchema.parse(JSON.parse((await this.call('network.current',args,4096)).toString('utf8')));
      if(i&&canonicalJson(next)!==canonicalJson(first))throw new ApproachNetworkUnavailable('network_region_changed',422);
      first=next;
    }
    return first;
  }
  async manifest(releaseId:string){const reply=ManifestReplySchema.parse(JSON.parse((await this.call('network.manifest',[releaseId],8*1024**2)).toString('utf8')));return {manifest:reply.manifest as unknown,sha256:reply.sha256};}
  async shard(releaseId:string,shardId:string){return this.call('network.shard',[releaseId,shardId],16*1024**2);}
}

/** Roads a car reaches a parking by. Paths, tracks and steps are walked, not driven to. */
export const DRIVABLE_HIGHWAYS:ReadonlySet<string>=new Set(['residential','service','unclassified','tertiary','tertiary_link','secondary','secondary_link','living_street']);
/** Routes one imported line over the network release it was prepared for; connects a parking to
 * a sector over it; finds the nearest mapped way (or drivable road) to a point. */
export type ImportApproachRouter={binding:ApproachNetworkBinding;
  route(line:readonly ApproachCoordinate[],radiusMetres:number,snapEndpoints?:{start?:boolean;end?:boolean}):ApproachSection[]|undefined;
  /** The shortest walk between two points each within `radiusMetres` of a mapped way, or nothing. */
  connect(from:ApproachCoordinate,to:ApproachCoordinate,radiusMetres:number):{coordinates:ApproachCoordinate[];distanceMetres:number;sections?:ApproachSection[]}|undefined;
  toOutline?(from:ApproachCoordinate,polygon:SectorPolygon,radiusMetres:number,maximumMetres:number):{coordinates:ApproachCoordinate[];distanceMetres:number;sections?:ApproachSection[]}|undefined;
  /** The nearest point on a mapped way (a drivable road when `drivable`) within `radiusMetres`, or nothing. */
  nearest(point:ApproachCoordinate,radiusMetres:number,drivable:boolean):{coordinate:ApproachCoordinate;distanceMetres:number;highway:string}|undefined;
  /** Whether this run holds every shard the point lies in: without them `nearest` knows nothing (it is not "no way"). */
  holds?(point:ApproachCoordinate):boolean};
/** The parking road check's view of the pinned network: the shards around given points, no routing graph. */
export type PointNetwork=Pick<ImportApproachRouter,'binding'|'nearest'>&{holds(point:ApproachCoordinate):boolean};
type Log=(event:Record<string,unknown>)=>void;
/** The same selection bounds Rockdev applies to one Follow section, per imported line; one run of the projection keeps at most a Rockdev selection of shard bytes. */
const LINE_SHARDS=256,LINE_BYTES=64*1024**2,MANIFESTS=4,PREPARED=4,ANSWER_BYTES=64*1024**2;
/** Prepared routing graphs are several times their shards' size: retention is bounded by the shards' bytes too, not only by count
 * (four graphs over large shard sets ran the owner out of heap, 11-10 16:44). */
const PREPARED_SHARD_BYTES=32*1024**2;
/** Bytes of shards one projection run may hold, bytes the process keeps cached, and how long one run may spend fetching.
 * The API keeps the defaults so a delivery holding the owner's write lock never waits long; the operator's replay,
 * which completes the access of every sector at once, runs with larger ones. */
export type ApproachNetworkBudget={runBytes:number;cacheBytes:number;fetchMs:number};
export const DEFAULT_APPROACH_NETWORK_BUDGET:ApproachNetworkBudget={runBytes:64*1024**2,cacheBytes:64*1024**2,fetchMs:15_000};
const reason=(error:unknown)=>error instanceof ApproachNetworkUnavailable?error.code:error instanceof Error?error.message.slice(0,200):'unknown';

/** Verified, bounded per-process cache of the geography service's approach
 * network, and the router the source projection uses against its current
 * release. All fetching happens before a plan is made, so planning stays
 * synchronous and deterministic for a release: replaying the same facts against
 * the same release reproduces the same Follow sections. */
export class ImportApproachNetwork{
  private readonly manifests=new Map<string,ApproachNetworkManifest>();
  private readonly shards=new Map<string,{shard:ApproachNetworkShard;bytes:number}>();private shardBytes=0;
  // A pinned release's shards never change, so a prepared selection and every route over it are the same in
  // every delivery. Both are kept for the process; a route is found once instead of once per delivery.
  private readonly prepared=new Map<string,ApproachNetworkPrepared>();
  private readonly preparedBytes=new Map<string,number>();
  private readonly answers=new Map<string,{value:unknown;bytes:number}>();private answerBytes=0;
  private reportedMissing=false;
  /** Drops the parsed shards, prepared routing graphs and cached answers (manifests stay: they are small). Their bounds
   * count raw JSON bytes while parsed shards and graph indexes are several times larger: after one terminal pass over the
   * Cabo/Sintra coast they held ~400 MiB of the owner's 1 GiB heap (11-20, the derivations memory gate). A pass releases
   * them when it ends; the next pass reads what it needs again from the geography service. */
  releaseCaches(){this.shards.clear();this.shardBytes=0;this.prepared.clear();this.preparedBytes.clear();this.answers.clear();this.answerBytes=0;}
  private readonly budget:ApproachNetworkBudget;
  constructor(private readonly source:ApproachNetworkSource,private readonly log:Log=event=>console.error(JSON.stringify(event)),budget:Partial<ApproachNetworkBudget>={},
    private readonly trails?:Pick<RockdevApproachTrails,'near'>,private readonly ledger?:ApproachEvidenceRecorder){
    this.budget={...DEFAULT_APPROACH_NETWORK_BUDGET,...budget};
  }
  /** Rockdev's authored trails near a point, without guide-drawn ones: a trail Rockdev materialized from an import is the
   * guide's drawing, never a path (isTrailEvidence; user 2026-11-21). Applies to new proofs and the terminal pass alike. */
  async authoredTrails(point:ApproachCoordinate,trace?:ApproachCoordinate[]){return this.trails?(await this.trails.near(point,trace)).filter(isTrailEvidence):[];}
  /** Map-matched ways along a walk (approach exposure v2, plan §A.3): the pinned Valhalla graph's way per point (≤512 per
   * call; a matched point within its trace distance, no route discontinuity) and each matched way's tags from the current
   * network release's shards. Undefined when the service or the release is unreachable: the samples then stay ungraded. */
  async matchedWays(points:readonly ApproachCoordinate[]):Promise<{graphSha256:string|null;releaseId:string;
    ways:({wayId:string;distance:number}|null)[];tags:Map<string,Record<string,string>>}|undefined>{
    if(!this.source.traceComparison||points.length<2)return undefined;
    let binding:ApproachNetworkBinding|null,manifest:ApproachNetworkManifest;
    try{binding=await this.source.current(points);if(!binding)return undefined;manifest=await this.manifest(binding);}
    catch(error){this.log({event:'climbing-approach-network-unavailable',reason:reason(error)});return undefined;}
    const ways:({wayId:string;distance:number}|null)[]=[];let graphSha256:string|null=null;
    for(let i=0;i<points.length;i+=512){const chunk=points.slice(i,i+512) as ApproachCoordinate[];
      if(chunk.length<2){ways.push(...chunk.map(()=>null));continue;}
      let reply:GeographyTraceReply;
      try{reply=await this.source.traceComparison(chunk);}catch(error){this.log({event:'climbing-approach-network-unavailable',reason:reason(error)});return undefined;}
      if(reply.status!=='MATCHED'){ways.push(...chunk.map(()=>null));continue;}
      if(graphSha256&&graphSha256!==reply.graphSha256)return undefined;
      graphSha256=reply.graphSha256;ways.push(...reply.points);
    }
    const wanted=new Set(ways.filter((w):w is {wayId:string;distance:number}=>Boolean(w)).map(w=>w.wayId)),tags=new Map<string,Record<string,string>>();
    for(const descriptor of ImportApproachNetwork.descriptors(manifest,points as ApproachCoordinate[])){
      let shard:ApproachNetworkShard;try{shard=await this.shard(manifest,descriptor.shardId);}catch{continue;}
      for(const edge of shard.edges)if(wanted.has(edge.wayId)&&!tags.has(edge.wayId))tags.set(edge.wayId,edge.tags);
    }
    return {graphSha256,releaseId:binding.releaseId,ways,tags};
  }
  /** Check selection again at issuance and when a recorded proof is consumed. */
  async isCurrent(request:ApproachEvidenceV2['request'],binding:ApproachNetworkBinding|null,graphSha256:string|null){
    if(!this.source.selection)return true;
    const reach=request.trace??(request.route?[request.route.from,request.route.to]:[]);
    const current=await this.source.selection([request.point,...reach]);
    return current.graphSha256===graphSha256&&canonicalJson(current.binding)===canonicalJson(binding);
  }
  /** Raw, current map evidence for producer-owned routing (approach evidence v2). It does not plan, classify or
   * persist any imported record. A proof is issued only with a definite Valhalla answer, and only after the owner
   * has recorded it in its ledger; a failed, unreachable or indefinite call issues nothing and is retried. */
  /** `record:false` (an operator preview) answers the same request without writing it to the ledger: a preview writes nothing. */
  async evidence(sourceId:string,raw:unknown,options:{record?:boolean}={}):Promise<ApproachEvidenceV2>{
    sourceId=z.string().uuid().parse(sourceId);const request=ApproachEvidenceRequestSchema.parse(raw),deadline=Date.now()+15_000;
    if(!this.trails)throw new ApproachNetworkUnavailable('authored_trails_unconfigured',503);
    if(options.record!==false&&!this.ledger)throw new ApproachNetworkUnavailable('approach_evidence_ledger_unconfigured',503);
    const reach=request.trace??(request.route?[request.route.from,request.route.to]:undefined);
    const authoredSections=await this.authoredTrails(request.point,reach),binding=await this.source.current([request.point,...(reach??[])]);
    let network:null|{binding:ApproachNetworkBinding;manifest:ApproachNetworkManifest;shards:ApproachNetworkShard[]}=null;
    if(binding){
      const manifest=await this.manifest(binding),selected=approachEvidenceRequestShards(manifest,request);
      if(selected.length>16||selected.reduce((sum,s)=>sum+s.byteSize,0)>APPROACH_EVIDENCE_SHARD_BYTES)
        throw new ApproachNetworkUnavailable('approach_evidence_selection_too_large',413);
      const shards:ApproachNetworkShard[]=[];
      for(const descriptor of selected){
        if(Date.now()>deadline)throw new ApproachNetworkUnavailable('approach_evidence_timeout',503);
        shards.push(await this.shard(manifest,descriptor.shardId));
      }
      network={binding,manifest,shards};
    }
    const answer=request.trace?await this.traceAnswer(request.trace):request.route?await this.routeAnswer(request.route.from,request.route.to,Boolean(request.route.stubs)&&routeStubsAllowed()):undefined;
    const coverage=answer?answer.result.status==='OUTSIDE_COVERAGE'?'OUTSIDE' as const:'INSIDE' as const:undefined;
    const issuedAt=new Date().toISOString(),proof={schemaVersion:2 as const,contract:'rocksuite.approach-evidence.v2' as const,
      sourceId,request,issuedAt,expiresAt:new Date(Date.parse(issuedAt)+60_000).toISOString(),
      ...(answer?{coverage,graphSha256:coverage==='INSIDE'?answer.graphSha256:null,[answer.kind]:answer.result}:{}),authoredSections,network};
    const canonical=canonicalJson(proof);
    if(Buffer.byteLength(canonical)>APPROACH_EVIDENCE_MAX_BYTES-1024)throw new ApproachNetworkUnavailable('approach_evidence_too_large',413);
    const issued=ApproachEvidenceV2Schema.parse({...proof,proofSha256:digest(canonical)});
    if(coverage==='INSIDE'&&!await this.isCurrent(request,binding,issued.graphSha256??null))
      throw new ApproachNetworkUnavailable('walking_release_changed',409);
    if(options.record!==false)await this.ledger!.record(issued);
    return issued;
  }
  private async traceAnswer(trace:ApproachCoordinate[]){
    let reply:GeographyTraceReply;
    try{if(!this.source.traceComparison)throw Error('unconfigured');reply=await this.source.traceComparison(trace);}
    catch{throw new ApproachNetworkUnavailable('approach_trace_unavailable',503);}
    if(reply.status==='NO_MATCH'&&!VALHALLA_NO_MATCH_CODES.includes(reply.valhallaErrorCode))throw new ApproachNetworkUnavailable('approach_trace_unavailable',503);
    if(reply.status==='MATCHED'&&reply.points.length!==trace.length)throw new ApproachNetworkUnavailable('approach_trace_unavailable',503);
    const {graphSha256,...result}=reply.status==='OUTSIDE_COVERAGE'?{graphSha256:null,...reply}:reply;
    return {kind:'trace' as const,graphSha256,result};
  }
  private async routeAnswer(from:ApproachCoordinate,to:ApproachCoordinate,stubs=false){
    let reply:GeographyRouteReply;
    try{if(!this.source.routeBetween)throw Error('unconfigured');reply=await this.source.routeBetween(from,to,stubs?{stubs:true}:{});}
    catch{throw new ApproachNetworkUnavailable('approach_route_unavailable',503);}
    if(reply.status==='NO_ROUTE'&&!VALHALLA_NO_ROUTE_CODES.includes(reply.valhallaErrorCode))throw new ApproachNetworkUnavailable('approach_route_unavailable',503);
    if(reply.status==='ROUTED'){
      // The connector starts and ends exactly on its endpoints; each snap leg stays within the alignment radius.
      // 2.11.0: a declared stub is that end's leg exactly (≤ ROUTE_STUB_MAX_METRES), answered only when asked, and the
      // route with its stubs passes the same guards the geography service applied.
      const c=reply.coordinates,first=c[0]!,last=c.at(-1)!,legFrom=approachMetres(c[0]!,c[1]!),legTo=approachMetres(c.at(-2)!,c.at(-1)!),s=reply.stubs;
      const leg=(metres:number,stub:number|undefined)=>stub?Math.abs(metres-stub)<=.5:metres<=DEFAULT_APPROACH_SNAP_RADIUS_METRES+0.5||c.length<=2;
      if(first[0]!==from[0]||first[1]!==from[1]||last[0]!==to[0]||last[1]!==to[1]||!leg(legFrom,s?.from)||!leg(legTo,s?.to)||
        s&&(!stubs||!routeStubsAcceptable({straightMetres:approachMetres(from,to),stubs:s,routeMetres:reply.distanceMetres+legFrom+legTo})))
        throw new ApproachNetworkUnavailable('approach_route_unavailable',503);
    }
    const {graphSha256,...result}=reply.status==='OUTSIDE_COVERAGE'?{graphSha256:null,...reply}:reply;
    return {kind:'route' as const,graphSha256,result};
  }
  async manifest(binding:ApproachNetworkBinding):Promise<ApproachNetworkManifest>{
    const key=`${binding.releaseId}:${binding.manifestSha256}`,cached=this.manifests.get(key);if(cached)return cached;
    const reply=await this.source.manifest(binding.releaseId),manifest=ApproachNetworkManifestSchema.parse(reply.manifest);
    if(manifest.releaseId!==binding.releaseId||digest(canonicalJson(manifest))!==reply.sha256||reply.sha256!==binding.manifestSha256)throw Error('Pinned approach network manifest digest does not match');
    while(this.manifests.size>=MANIFESTS)this.manifests.delete(this.manifests.keys().next().value!);
    this.manifests.set(key,manifest);return manifest;
  }
  private shardKey(releaseId:string,shardId:string){return `${releaseId}:${shardId}`;}
  async shard(manifest:ApproachNetworkManifest,shardId:string):Promise<ApproachNetworkShard>{
    const key=this.shardKey(manifest.releaseId,shardId),cached=this.shards.get(key);
    if(cached){this.shards.delete(key);this.shards.set(key,cached);return cached.shard;}
    const descriptor=manifest.shards.find(s=>s.shardId===shardId);if(!descriptor)throw Error('Pinned network shard is unavailable');
    const bytes=await this.source.shard(manifest.releaseId,shardId);
    if(bytes.length!==descriptor.byteSize||digest(bytes)!==descriptor.sha256)throw Error('Pinned approach network shard integrity');
    const shard=ApproachNetworkShardSchema.parse(JSON.parse(bytes.toString('utf8')));
    if(shard.releaseId!==manifest.releaseId||shard.shardId!==shardId||canonicalJson(shard.bounds)!==canonicalJson(descriptor.bounds))throw Error('Pinned network shard identity differs');
    while(this.shardBytes+bytes.length>this.budget.cacheBytes&&this.shards.size){const oldest=this.shards.keys().next().value!;this.shardBytes-=this.shards.get(oldest)!.bytes;this.shards.delete(oldest);}
    this.shards.set(key,{shard,bytes:bytes.length});this.shardBytes+=bytes.length;return shard;
  }
  /** The shards a line's vertices select, as the editor selects them for a Follow section of up to 128 points. */
  static descriptors(manifest:ApproachNetworkManifest,line:readonly ApproachCoordinate[]){
    const chosen=new Map<string,ApproachNetworkManifest['shards'][number]>();
    const select=(anchors:readonly ApproachCoordinate[])=>{for(const descriptor of approachNetworkShardsForAnchors(manifest,anchors))chosen.set(descriptor.shardId,descriptor);};
    for(let start=0;start<line.length-1;start+=MAXIMUM_FOLLOW_ANCHORS-1)select(line.slice(start,start+MAXIMUM_FOLLOW_ANCHORS));
    if(line.length>MAXIMUM_FOLLOW_ANCHORS)select([[Math.min(...line.map(p=>p[0])),Math.min(...line.map(p=>p[1]))],[Math.max(...line.map(p=>p[0])),Math.max(...line.map(p=>p[1]))]]);
    return [...chosen.values()].sort((a,b)=>a.shardId.localeCompare(b.shardId));
  }
  /** Fetch what these lines need from the current release. Without a current
   * release, or when the service cannot be reached, imports keep their lines
   * free this time and the next replay routes them. */
  /** Nearest-way questions for points (the parking road check): only the shards within `radiusMetres` of each point, and
   * no routing graph. The routing selection's 5 km halo took nine dense shards around Serra de Sintra, over
   * prepareApproachNetwork's one-million-coordinate bound, and its SEARCH_LIMIT was read as "no way within 1 km" while the
   * shard under Place P1 (on the EN247-3) holds a way 4 m away (11-20). */
  async forPoints(points:readonly ApproachCoordinate[],radiusMetres:number,now:()=>number=Date.now):Promise<PointNetwork|undefined>{
    const deadline=now()+this.budget.fetchMs;
    let binding:ApproachNetworkBinding|null;
    try{binding=await this.source.current(points);}catch(error){this.log({event:'climbing-approach-network-unavailable',reason:reason(error)});return undefined;}
    if(!binding){if(!this.reportedMissing)this.log({event:'climbing-approach-network-missing'});this.reportedMissing=true;return undefined;}
    let manifest:ApproachNetworkManifest;
    try{manifest=await this.manifest(binding);}catch(error){this.log({event:'climbing-approach-network-unavailable',reason:reason(error)});return undefined;}
    const near=(p:ApproachCoordinate,metres:number)=>{const dy=metres/111_195,dx=dy/Math.max(.1,Math.cos(p[1]*Math.PI/180));
      return manifest.shards.filter(s=>s.bounds[0]<=p[0]+dx&&s.bounds[2]>=p[0]-dx&&s.bounds[1]<=p[1]+dy&&s.bounds[3]>=p[1]-dy);};
    const held=new Map<string,ApproachNetworkShard>();let heldBytes=0,skipped=0,late=0;
    for(const p of points){
      const descriptors=near(p,radiusMetres),missing=descriptors.filter(d=>!held.has(d.shardId)),added=missing.reduce((sum,d)=>sum+d.byteSize,0);
      if(!descriptors.length)continue;
      if(heldBytes+added>this.budget.runBytes){skipped++;continue;}
      if(missing.some(d=>!this.shards.has(this.shardKey(manifest.releaseId,d.shardId)))&&now()>deadline){late++;continue;}
      for(const d of missing){
        try{held.set(d.shardId,await this.shard(manifest,d.shardId));heldBytes+=d.byteSize;}
        catch(error){this.log({event:'climbing-approach-network-shard-unavailable',shardId:d.shardId,reason:reason(error)});}
      }
    }
    if(skipped)this.log({event:'climbing-approach-points-beyond-network-budget',points:skipped});
    if(late)this.log({event:'climbing-approach-points-after-network-time-budget',points:late});
    const covering=(p:ApproachCoordinate,metres:number)=>{const descriptors=near(p,Math.min(metres,radiusMetres));
      return descriptors.length&&descriptors.every(d=>held.has(d.shardId))?descriptors.map(d=>held.get(d.shardId)!):undefined;};
    return {binding,holds:p=>Boolean(covering(p,radiusMetres)),nearest:(p,metres,drivable)=>{
      const shards=covering(p,metres);if(!shards)return undefined;
      const edges=shards.flatMap(s=>s.edges).filter(edge=>!drivable||DRIVABLE_HIGHWAYS.has(edge.tags.highway??''));if(!edges.length)return undefined;
      try{const found=nearestApproachEdge(p,edges,Math.min(metres,radiusMetres));
        return {coordinate:found.coordinate,distanceMetres:found.distance,highway:found.edge.tags.highway??''};}
      catch(error){if(error instanceof ApproachSnapError)return undefined;throw error;}
    }};
  }
  async forLines(lines:readonly (readonly ApproachCoordinate[])[],now:()=>number=Date.now):Promise<ImportApproachRouter|undefined>{
    const deadline=now()+this.budget.fetchMs;
    let binding:ApproachNetworkBinding|null;
    try{binding=await this.source.current(lines.flat());}catch(error){this.log({event:'climbing-approach-network-unavailable',reason:reason(error)});return undefined;}
    if(!binding){if(!this.reportedMissing)this.log({event:'climbing-approach-network-missing'});this.reportedMissing=true;return undefined;}
    let manifest:ApproachNetworkManifest;
    try{manifest=await this.manifest(binding);}catch(error){this.log({event:'climbing-approach-network-unavailable',reason:reason(error)});return undefined;}
    const held=new Map<string,ApproachNetworkShard>();let heldBytes=0,skipped=0,late=0;
    for(const line of lines){
      if(line.length<2)continue;
      const descriptors=ImportApproachNetwork.descriptors(manifest,line),bytes=descriptors.reduce((sum,d)=>sum+d.byteSize,0);
      const missing=descriptors.filter(d=>!held.has(this.shardKey(manifest.releaseId,d.shardId))),added=missing.reduce((sum,d)=>sum+d.byteSize,0);
      if(descriptors.length>LINE_SHARDS||bytes>LINE_BYTES||heldBytes+added>this.budget.runBytes){skipped++;continue;}
      // Cached shards cost nothing; only shards still to fetch are subject to the run's time budget.
      if(missing.some(d=>!this.shards.has(this.shardKey(manifest.releaseId,d.shardId)))&&now()>deadline){late++;continue;}
      for(const descriptor of descriptors){const key=this.shardKey(manifest.releaseId,descriptor.shardId);if(held.has(key))continue;
        try{held.set(key,await this.shard(manifest,descriptor.shardId));heldBytes+=descriptor.byteSize;}
        catch(error){this.log({event:'climbing-approach-network-shard-unavailable',shardId:descriptor.shardId,reason:reason(error)});}
      }
    }
    if(skipped)this.log({event:'climbing-approach-lines-beyond-network-budget',lines:skipped});
    if(late)this.log({event:'climbing-approach-lines-after-network-time-budget',lines:late});
    const prepared=this.prepared,answers=this.answers,log=this.log,releaseId=manifest.releaseId,self=this;
    // A selection over the routing graph's coordinate bound is refused, not "no way": say so (11-20, Serra de Sintra).
    const refused=(error:unknown,question:string)=>{if(error instanceof ApproachSnapError&&error.code==='SEARCH_LIMIT')log({event:'climbing-approach-network-selection-too-large',question});};
    const selection=(line:readonly ApproachCoordinate[])=>{
      const descriptors=ImportApproachNetwork.descriptors(manifest,line),shards:ApproachNetworkShard[]=[];
      for(const descriptor of descriptors){const shard=held.get(`${releaseId}:${descriptor.shardId}`);if(!shard)return undefined;shards.push(shard);}
      if(!shards.length)return undefined;
      const key=releaseId+':'+descriptors.map(d=>d.shardId).join(',');let network=prepared.get(key);
      const bytes=descriptors.reduce((sum,d)=>sum+d.byteSize,0),sizes=self.preparedBytes;
      if(!network){network=prepareApproachNetwork(shards);
        let held=[...sizes.values()].reduce((a,b)=>a+b,0);
        while(prepared.size&&(prepared.size>=PREPARED||held+bytes>PREPARED_SHARD_BYTES)){
          const oldest=prepared.keys().next().value!;held-=sizes.get(oldest)??0;prepared.delete(oldest);sizes.delete(oldest);}}
      else prepared.delete(key);
      // A graph over more shards than the whole bound is used for this answer but never kept.
      if(bytes<=PREPARED_SHARD_BYTES){prepared.set(key,network);sizes.set(key,bytes);}
      return {shards,network,key};
    };
    // The answer depends only on the release, the shards selected and the question; callers get their own copy.
    const remember=<T>(selected:string,question:unknown,answer:()=>T):T=>{
      const key=selected+'|'+JSON.stringify(question);
      const found=answers.get(key);
      if(found){answers.delete(key);answers.set(key,found);return structuredClone(found.value as T);}
      const value=answer(),bytes=2*(key.length+(value===undefined?0:JSON.stringify(value).length));
      while(answers.size&&self.answerBytes+bytes>ANSWER_BYTES){const oldest=answers.keys().next().value!;self.answerBytes-=answers.get(oldest)!.bytes;answers.delete(oldest);}
      if(bytes<=ANSWER_BYTES){answers.set(key,{value,bytes});self.answerBytes+=bytes;}
      return structuredClone(value);
    };
    return {binding,route(line,radiusMetres,snapEndpoints){
      try{
        const held=selection(line);if(!held)return undefined;
        return remember(held.key,['route',line,radiusMetres,snapEndpoints??null],()=>{
          try{return routeApproachLine(held.shards,binding!,line,radiusMetres,{prepared:held.network,...(snapEndpoints?{snapEndpoints}:{})});}
          catch(error){log({event:'climbing-approach-line-unrouted',reason:reason(error)});return undefined;}});
      }catch(error){log({event:'climbing-approach-line-unrouted',reason:reason(error)});return undefined;}
    },connect(from,to,radiusMetres){
      try{
        const held=selection([from,to]);if(!held)return undefined;
        return remember(held.key,['connect',from,to,radiusMetres],()=>{
          try{const section=followApproachAnchors(held.shards,binding!,[from,to],radiusMetres,{prepared:held.network});
            return {coordinates:section.coordinates,distanceMetres:section.coordinates.slice(1).reduce((sum,p,i)=>sum+approachMetres(section.coordinates[i]!,p),0),sections:[section]};}
          catch(error){refused(error,'connection');if(!(error instanceof ApproachSnapError))log({event:'climbing-approach-connection-unrouted',reason:reason(error)});return undefined;}});
      }catch(error){refused(error,'connection');if(!(error instanceof ApproachSnapError))log({event:'climbing-approach-connection-unrouted',reason:reason(error)});return undefined;}
    },toOutline(from,polygon,radiusMetres,maximumMetres){
      try{const held=selection([from,from]);if(!held)return undefined;
        return remember(held.key,['outline',from,polygon,radiusMetres,maximumMetres],()=>{
          return mappedApproachOutlineRoute({shards:held.shards,binding:binding!},from,polygon,radiusMetres,maximumMetres,{prepared:held.network});
        });
      }catch(error){refused(error,'outline');if(!(error instanceof ApproachSnapError))log({event:'climbing-approach-outline-unrouted',reason:reason(error)});return undefined;}
    },holds(point){
      const descriptors=ImportApproachNetwork.descriptors(manifest,[point,point]);
      return descriptors.length>0&&descriptors.every(d=>held.has(`${releaseId}:${d.shardId}`));
    },nearest(point,radiusMetres,drivable){
      try{
        const held=selection([point,point]);if(!held)return undefined;
        return remember(held.key,['nearest',point,radiusMetres,drivable],()=>{
          try{const edges=drivable?held.network.edges.filter(edge=>DRIVABLE_HIGHWAYS.has(edge.tags.highway??'')):held.network.edges;
            if(!edges.length)return undefined;
            const found=nearestApproachEdge(point,edges,radiusMetres);
            return {coordinate:found.coordinate,distanceMetres:found.distance,highway:found.edge.tags.highway??''};}
          catch(error){refused(error,'nearest');if(!(error instanceof ApproachSnapError))log({event:'climbing-approach-nearest-unavailable',reason:reason(error)});return undefined;}});
      }catch(error){refused(error,'nearest');if(!(error instanceof ApproachSnapError))log({event:'climbing-approach-nearest-unavailable',reason:reason(error)});return undefined;}
    }};
  }
}

/** `CLIMBING_GEOGRAPHY_ORIGIN` (the geography service's private HTTPS origin) and
 * `CLIMBING_GEOGRAPHY_TOKEN_FILE` (a private file holding the owner's own
 * `climbing` provider bearer token, 43–256 URL-safe characters) configure the
 * network. Both or neither; without them imports keep free lines where no
 * authored trail exists, which is reported once. */
export async function approachNetworkFromEnvironment(readPrivate:(name:string,maximum:number)=>Promise<string>,
  log:Log=event=>console.error(JSON.stringify(event)),ledger?:ApproachEvidenceRecorder):Promise<ImportApproachNetwork|undefined>{
  const origin=process.env.CLIMBING_GEOGRAPHY_ORIGIN,tokenFile=process.env.CLIMBING_GEOGRAPHY_TOKEN_FILE;
  // CLIMBING_APPROACH_NETWORK_RUN_MIB / _CACHE_MIB / _FETCH_SECONDS widen the budgets for the operator's replays (1–1024 MiB, 1–600 s).
  const number=(name:string,fallback:number,scale:number,max:number)=>{const raw=process.env[name];if(raw===undefined)return fallback;
    const value=z.coerce.number().int().min(1).max(max).parse(raw)*scale;return value;};
  const budget:ApproachNetworkBudget={runBytes:number('CLIMBING_APPROACH_NETWORK_RUN_MIB',DEFAULT_APPROACH_NETWORK_BUDGET.runBytes,1024**2,1024),
    cacheBytes:number('CLIMBING_APPROACH_NETWORK_CACHE_MIB',DEFAULT_APPROACH_NETWORK_BUDGET.cacheBytes,1024**2,1024),
    fetchMs:number('CLIMBING_APPROACH_NETWORK_FETCH_SECONDS',DEFAULT_APPROACH_NETWORK_BUDGET.fetchMs,1000,600)};
  if(Boolean(origin)!==Boolean(tokenFile))throw Error('The approach network needs both CLIMBING_GEOGRAPHY_ORIGIN and CLIMBING_GEOGRAPHY_TOKEN_FILE');
  if(!origin||!tokenFile){log({event:'climbing-approach-network-unconfigured'});return undefined;}
  if(!isAbsolute(tokenFile))throw Error('CLIMBING_GEOGRAPHY_TOKEN_FILE must be an absolute path');
  const providers=process.env.CLIMBING_SOURCES_FILE?z.object({providers:z.object({rockdev:z.object({origin:z.string(),token:z.string()})})})
    .parse(JSON.parse(await readPrivate('CLIMBING_SOURCES_FILE',65_536))).providers:undefined;
  return new ImportApproachNetwork(new GeographyApproachNetworkClient({origin,token:(await readPrivate('CLIMBING_GEOGRAPHY_TOKEN_FILE',512)).trim()}),log,budget,
    providers?new RockdevApproachTrails(providers.rockdev):undefined,ledger);
}
