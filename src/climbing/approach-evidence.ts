import {z} from 'zod';
import {ApproachTrailRequestSchema,ApproachTrailProofSchema,ApproachNetworkBindingSchema,ApproachNetworkManifestSchema,ApproachNetworkShardSchema,
  APPROACH_TRAIL_READ_METRES,ApproachCoordinateSchema,type ApproachCoordinate,type ApproachNetworkManifest} from './approach-network.js';
import {IsoDateTimeSchema,Sha256Schema} from './source-common.js';
import {canonicalJson} from '../map/canonical-json.js';

export const APPROACH_EVIDENCE_MAX_BYTES=48*1024*1024;
export const APPROACH_EVIDENCE_SHARD_BYTES=32*1024*1024;
/** Every shard a permitted terminal walk could enter. This bounded selection is
 * shared by evidence retrieval and validation; omitted shards are not absence. */
export function approachEvidenceShards(manifest:ApproachNetworkManifest,point:ApproachCoordinate,trace:ApproachCoordinate[]=[]){
  const [x,y]=point,dy=APPROACH_TRAIL_READ_METRES/111_000,dx=dy/Math.max(.08,Math.cos(y*Math.PI/180));
  const xs=[x,...trace.map(p=>p[0])],ys=[y,...trace.map(p=>p[1])];
  return manifest.shards.filter(s=>s.bounds[0]<=Math.max(...xs)+dx&&s.bounds[2]>=Math.min(...xs)-dx&&
    s.bounds[1]<=Math.max(...ys)+dy&&s.bounds[3]>=Math.min(...ys)-dy);
}
export const PedestrianTraceSchema=z.object({graphSha256:Sha256Schema,
  points:z.array(z.object({wayId:z.string().regex(/^[1-9][0-9]*$/u),distance:z.number().finite().nonnegative()}).strict().nullable()).min(2).max(512)}).strict();
export type PedestrianTrace=z.infer<typeof PedestrianTraceSchema>;
export const ApproachEvidenceSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rocksuite.approach-evidence.v1'),sourceId:z.string().uuid(),
  request:ApproachTrailRequestSchema,issuedAt:IsoDateTimeSchema,expiresAt:IsoDateTimeSchema,
  trace:PedestrianTraceSchema.nullable().optional(),
  authoredSections:ApproachTrailProofSchema.shape.sections,
  network:z.object({binding:ApproachNetworkBindingSchema,manifest:ApproachNetworkManifestSchema,
    shards:z.array(ApproachNetworkShardSchema).max(16)}).strict().nullable(),proofSha256:Sha256Schema,
}).strict().superRefine((evidence,ctx)=>{
  if(evidence.trace&&evidence.trace.points.length!==evidence.request.trace?.length)ctx.addIssue({code:'custom',message:'Trace response must cover the submitted points'});
  const network=evidence.network;if(!network)return;
  const expected=approachEvidenceShards(network.manifest,evidence.request.point,evidence.request.trace),ids=new Set(network.shards.map(s=>s.shardId));
  if(network.binding.releaseId!==network.manifest.releaseId||ids.size!==network.shards.length||expected.length!==ids.size||
    expected.some(s=>!ids.has(s.shardId))||network.shards.some(s=>s.releaseId!==network.binding.releaseId)||
    expected.reduce((sum,s)=>sum+s.byteSize,0)>APPROACH_EVIDENCE_SHARD_BYTES)
    ctx.addIssue({code:'custom',message:'Approach evidence must contain the complete bounded pinned selection'});
});
export type ApproachEvidence=z.infer<typeof ApproachEvidenceSchema>;
const hash=async(value:unknown)=>[...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonicalJson(value))))]
  .map(byte=>byte.toString(16).padStart(2,'0')).join('');

/** Pure proof verification for the import producer. No records, classifications,
 * approval or storage are changed by retrieving this geographic evidence. */
export async function verifyApproachEvidence(raw:unknown,expected:{sourceId:string;request:z.infer<typeof ApproachTrailRequestSchema>},now=Date.now()):Promise<ApproachEvidence>{
  const proof=ApproachEvidenceSchema.parse(raw),{proofSha256,...unsigned}=proof,issued=Date.parse(proof.issuedAt),expires=Date.parse(proof.expiresAt);
  if(proof.sourceId!==expected.sourceId||canonicalJson(proof.request)!==canonicalJson(expected.request)||
    issued>now+30_000||issued<now-120_000||expires<=now||expires<=issued||expires-issued>120_000||await hash(unsigned)!==proofSha256)
    throw Error('Invalid or expired approach evidence');
  if(proof.network){
    const {binding,manifest,shards}=proof.network;
    if(await hash(manifest)!==binding.manifestSha256)throw Error('Approach network manifest integrity');
    // The reader checked immutable byte hashes before parsing the shards. Their
    // canonical transport form is bound by this fresh authenticated proof; JSON
    // property ordering must not be confused with the original artifact bytes.
    for(const shard of shards){const descriptor=manifest.shards.find(s=>s.shardId===shard.shardId)!;
      if(canonicalJson(shard.bounds)!==canonicalJson(descriptor.bounds))
        throw Error('Approach network shard integrity');}
  }
  return proof;
}

/* ---- Approach evidence v2 (package 2.1.0, delivery rules 5) ------------------------------------------------
 * The owner asks the pinned Valhalla pedestrian graph either to map-match one source stretch (`trace`) or to
 * route between two known endpoints (`route`), and records every proof it issues in its ledger. Coverage is
 * explicit; NO_MATCH and NO_ROUTE are definite graph answers, issued only for allow-listed Valhalla error codes.
 * Any other failure issues no proof at all: an unavailable or failed call is never a comparison result. */
export const ApproachEvidenceRequestSchema=ApproachTrailRequestSchema.extend({
  /** `stubs` (2.11.0, rules 7): the asker accepts a route over as much of the walk as the network allows, with the
   * off-network remainder at either end returned as a stub (see ROUTE_STUB_MAX_METRES). Without it, as before. */
  route:z.object({from:ApproachCoordinateSchema,to:ApproachCoordinateSchema,stubs:z.literal(true).optional()}).strict().optional(),
}).strict().refine(r=>!(r.trace&&r.route),'Approach evidence answers one trace or one route');
export type ApproachEvidenceRequest=z.infer<typeof ApproachEvidenceRequestSchema>;
/** Valhalla's definite "the graph has no answer" error codes (HTTP 400): docs/rocksuite-v2.md, "Valhalla answers"
 * (171 and 444 observed on the pinned image). Everything else (limits, parse errors, timeouts) is unavailable. */
export const VALHALLA_NO_ROUTE_CODES:readonly number[]=[170,171,442];
/** Route stubs (2.11.0; user 2026-11-21, Altos Picos: "you could take existing trails to much closer and only then is no
 * route truthful"). When an endpoint lies off the walkable network (Valhalla 171 at the alignment radius), the route runs
 * from and to the NEAREST network points, and only the remainder is a stub: a straight, unverified piece. A stub within
 * the alignment radius stays inside the mapped line, as before (user 2026-11-19: short joins stay). The bounds refuse
 * absurd snaps only, never keep a stub long: */
export const ROUTE_STUB_SNAP_METRES=10;
/** - an endpoint farther than this from any walkable way (sea, islands) is no route at all; */
export const ROUTE_STUB_MAX_METRES=150;
/** - the network must carry the walk: the stubs together stay under this share of the straight distance; */
export const ROUTE_STUB_SHARE=.5;
/** - and the route is not another valley's path: at most this factor of the straight distance, plus the slack. */
export const ROUTE_STUB_DETOUR_FACTOR=2,ROUTE_STUB_DETOUR_SLACK_METRES=200;
export const RouteStubsSchema=z.object({from:z.number().finite().nonnegative().max(ROUTE_STUB_MAX_METRES),
  to:z.number().finite().nonnegative().max(ROUTE_STUB_MAX_METRES)}).strict().refine(s=>s.from>0||s.to>0,'Route stubs name at least one stub');
export type RouteStubs=z.infer<typeof RouteStubsSchema>;
/** Whether a route with these stubs replaces the straight connector (the guards above). Metres throughout. */
export function routeStubsAcceptable(input:{straightMetres:number;stubs:RouteStubs;routeMetres:number}){
  const {straightMetres,stubs,routeMetres}=input;
  return stubs.from<=ROUTE_STUB_MAX_METRES&&stubs.to<=ROUTE_STUB_MAX_METRES&&stubs.from+stubs.to<ROUTE_STUB_SHARE*straightMetres&&
    routeMetres<=ROUTE_STUB_DETOUR_FACTOR*straightMetres+ROUTE_STUB_DETOUR_SLACK_METRES;
}
export const VALHALLA_NO_MATCH_CODES:readonly number[]=[171,443,444];
const ValhallaCode=z.number().int().min(100).max(999);
export const ApproachTraceResultSchema=z.discriminatedUnion('status',[
  z.object({status:z.literal('MATCHED'),points:PedestrianTraceSchema.shape.points}).strict(),
  z.object({status:z.literal('NO_MATCH'),valhallaErrorCode:ValhallaCode.refine(c=>VALHALLA_NO_MATCH_CODES.includes(c))}).strict(),
  z.object({status:z.literal('OUTSIDE_COVERAGE')}).strict(),
]);
export const ApproachRouteResultSchema=z.discriminatedUnion('status',[
  /** With `stubs`, coordinates are [from, network…, to]: the first edge is the `from` stub when stubs.from>0 and the
   * last edge the `to` stub when stubs.to>0; everything between is Valhalla's path. */
  z.object({status:z.literal('ROUTED'),coordinates:z.array(ApproachCoordinateSchema).min(2).max(16384),
    distanceMetres:z.number().finite().nonnegative(),stubs:RouteStubsSchema.optional()}).strict(),
  z.object({status:z.literal('NO_ROUTE'),valhallaErrorCode:ValhallaCode.refine(c=>VALHALLA_NO_ROUTE_CODES.includes(c))}).strict(),
  z.object({status:z.literal('OUTSIDE_COVERAGE')}).strict(),
]);
/** The geography service's replies, which also name the pinned graph (the navigation image digest). */
const Graph={graphSha256:Sha256Schema};
export const GeographyTraceReplySchema=z.discriminatedUnion('status',[
  z.object({status:z.literal('MATCHED'),points:PedestrianTraceSchema.shape.points,...Graph}).strict(),
  z.object({status:z.literal('NO_MATCH'),valhallaErrorCode:ValhallaCode,...Graph}).strict(),
  z.object({status:z.literal('OUTSIDE_COVERAGE')}).strict(),
]);
export const GeographyRouteReplySchema=z.discriminatedUnion('status',[
  z.object({status:z.literal('ROUTED'),coordinates:z.array(ApproachCoordinateSchema).min(2).max(16384),distanceMetres:z.number().finite().nonnegative(),
    stubs:RouteStubsSchema.optional(),...Graph}).strict(),
  z.object({status:z.literal('NO_ROUTE'),valhallaErrorCode:ValhallaCode,...Graph}).strict(),
  z.object({status:z.literal('OUTSIDE_COVERAGE')}).strict(),
]);
export type GeographyTraceReply=z.infer<typeof GeographyTraceReplySchema>;
export type GeographyRouteReply=z.infer<typeof GeographyRouteReplySchema>;
/** Shard selection for a v2 request: the trail point plus the compared stretch or both route endpoints. */
export function approachEvidenceRequestShards(manifest:ApproachNetworkManifest,request:ApproachEvidenceRequest){
  return approachEvidenceShards(manifest,request.point,request.trace??(request.route?[request.route.from,request.route.to]:[]));
}
export const ApproachEvidenceV2Schema=z.object({schemaVersion:z.literal(2),contract:z.literal('rocksuite.approach-evidence.v2'),
  sourceId:z.string().uuid(),request:ApproachEvidenceRequestSchema,issuedAt:IsoDateTimeSchema,expiresAt:IsoDateTimeSchema,
  coverage:z.enum(['INSIDE','OUTSIDE']).optional(),graphSha256:Sha256Schema.nullable().optional(),
  trace:ApproachTraceResultSchema.optional(),route:ApproachRouteResultSchema.optional(),
  authoredSections:ApproachTrailProofSchema.shape.sections,
  network:z.object({binding:ApproachNetworkBindingSchema,manifest:ApproachNetworkManifestSchema,
    shards:z.array(ApproachNetworkShardSchema).max(16)}).strict().nullable(),proofSha256:Sha256Schema,
}).strict().superRefine((evidence,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  const {request}=evidence,asked=Boolean(request.trace||request.route);
  if(Boolean(request.trace)!==Boolean(evidence.trace)||Boolean(request.route)!==Boolean(evidence.route))issue('Approach evidence answers exactly what was asked');
  if(asked!==(evidence.coverage!==undefined)||asked!==(evidence.graphSha256!==undefined))issue('A Valhalla answer states its coverage and graph');
  const results=[evidence.trace,evidence.route].filter(Boolean);
  if(evidence.coverage==='OUTSIDE'&&(evidence.graphSha256!==null||results.some(r=>r!.status!=='OUTSIDE_COVERAGE')))issue('Outside coverage nothing is compared');
  if(evidence.coverage==='INSIDE'&&(!evidence.graphSha256||results.some(r=>r!.status==='OUTSIDE_COVERAGE')))issue('Inside coverage the pinned graph answers');
  if(evidence.trace?.status==='MATCHED'&&evidence.trace.points.length!==request.trace?.length)issue('Trace response must cover the submitted points');
  if(evidence.route?.status==='ROUTED'&&evidence.route.stubs){
    if(!request.route?.stubs)issue('Route stubs are answered only when asked');
    const c=evidence.route.coordinates,inner=c.length-(evidence.route.stubs.from>0?1:0)-(evidence.route.stubs.to>0?1:0);
    if(inner<2)issue('A stubbed route keeps a mapped path between its stubs');
  }
  const network=evidence.network;if(!network)return;
  const expected=approachEvidenceRequestShards(network.manifest,request),ids=new Set(network.shards.map(s=>s.shardId));
  if(network.binding.releaseId!==network.manifest.releaseId||ids.size!==network.shards.length||expected.length!==ids.size||
    expected.some(s=>!ids.has(s.shardId))||network.shards.some(s=>s.releaseId!==network.binding.releaseId)||
    expected.reduce((sum,s)=>sum+s.byteSize,0)>APPROACH_EVIDENCE_SHARD_BYTES)
    issue('Approach evidence must contain the complete bounded pinned selection');
});
export type ApproachEvidenceV2=z.infer<typeof ApproachEvidenceV2Schema>;
/** Pure verification of a fresh v2 proof for the import producer (expiry, request binding, digests). */
export async function verifyApproachEvidenceV2(raw:unknown,expected:{sourceId:string;request:ApproachEvidenceRequest},now=Date.now()):Promise<ApproachEvidenceV2>{
  const proof=ApproachEvidenceV2Schema.parse(raw),{proofSha256,...unsigned}=proof,issued=Date.parse(proof.issuedAt),expires=Date.parse(proof.expiresAt);
  if(proof.sourceId!==expected.sourceId||canonicalJson(proof.request)!==canonicalJson(expected.request)||
    issued>now+30_000||issued<now-120_000||expires<=now||expires<=issued||expires-issued>120_000||await hash(unsigned)!==proofSha256)
    throw Error('Invalid or expired approach evidence');
  if(proof.network){
    const {binding,manifest,shards}=proof.network;
    if(await hash(manifest)!==binding.manifestSha256)throw Error('Approach network manifest integrity');
    for(const shard of shards){const descriptor=manifest.shards.find(s=>s.shardId===shard.shardId)!;
      if(canonicalJson(shard.bounds)!==canonicalJson(descriptor.bounds))throw Error('Approach network shard integrity');}
  }
  return proof;
}
/** The evidence one guide comparison reads: compareGuideTrace accepts a v1 proof or this view of a v2 proof.
 * Only MATCHED points can confirm a mapped way; NO_MATCH leaves every source stretch unmatched by the graph. */
export function guideComparisonEvidence(proof:Pick<ApproachEvidenceV2,'network'|'authoredSections'|'trace'>){
  return {network:proof.network,authoredSections:proof.authoredSections,
    trace:proof.trace?.status==='MATCHED'?{points:proof.trace.points}:null};
}
/** sha256 of the canonical JSON of compared coordinates: a TRACE chunk, or [from, to] for a ROUTE. */
export async function comparisonTraceSha256(coordinates:readonly ApproachCoordinate[]){return hash(coordinates);}
