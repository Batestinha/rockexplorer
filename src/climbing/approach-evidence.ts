import {z} from 'zod';
import {ApproachTrailRequestSchema,ApproachTrailProofSchema,ApproachNetworkBindingSchema,ApproachNetworkManifestSchema,ApproachNetworkShardSchema,
  APPROACH_TRAIL_READ_METRES,type ApproachCoordinate,type ApproachNetworkManifest} from './approach-network.js';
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
