import type {PoolClient} from 'pg';
import {z} from 'zod';
import {canonicalHash} from './canonical-hash.js';

// The original RockDev create DTO varied by release. Hash the complete DTO;
// a later metadata edit or an attachment to an existing climb has a different receipt.
const Body=z.object({
  mutationId:z.string().uuid(),drawingDocumentId:z.string().uuid(),
  gradeSystem:z.literal('Font').optional(),gradeValue:z.string().min(1).max(50).optional(),
  sourceProblemId:z.never().optional(),targetCatalogEntityId:z.never().optional(),
  expectedSourceRevision:z.never().optional(),baseCatalogVersion:z.never().optional(),
}).passthrough().refine(v=>(v.gradeSystem===undefined)===(v.gradeValue===undefined),'Incomplete creation grade');

export const CreationEvidenceSchema=z.object({
  contract:z.literal('rockdev.historical-creation-requests.v1'),
  requests:z.array(z.object({recordId:z.string().uuid(),creationRequest:z.object({
    schemaVersion:z.literal(1),kind:z.literal('TOPO_LINE_CREATED'),body:Body,
  }).strict()}).strict()).max(5000),
}).strict();
export type CreationRequests=z.infer<typeof CreationEvidenceSchema>['requests'];

export async function verifiedStartingGrades(db:PoolClient,requests:CreationRequests){
  const result=new Map<string,{grade:{system:string;value:string}|null;requestSha256:string;legacyPayloadSha256:string}>();
  if(!requests.length)return result;
  const ids=requests.map(r=>r.recordId);
  if(new Set(ids).size!==ids.length)throw Error('Duplicate creation proof for the same climb');
  const history=await db.query<{record_id:string;payload_sha256:string;mutation_id:string;drawing_id:string;request_sha256:string}>(`
    SELECT record_id,payload_sha256,payload#>>'{data,mutation_id}' mutation_id,
      payload#>>'{data,drawing_document_id}' drawing_id,payload#>>'{data,request_sha256}' request_sha256
    FROM climbing.imported_records WHERE record_id=ANY($1::text[]) AND origin='rockdev' AND payload->>'type'='topoLines'
      AND payload#>>'{data,id}'=record_id AND payload#>>'{data,created_by}' IS NOT NULL
      AND payload#>>'{data,target_catalog_entity_id}' IS NULL AND payload#>>'{data,base_catalog_version}' IS NULL`,[ids]);
  for(const {recordId,creationRequest} of requests){
    const {body}=creationRequest,hash=canonicalHash(creationRequest);
    const matched=history.rows.filter(row=>row.record_id===recordId&&row.mutation_id===body.mutationId&&
      row.drawing_id===body.drawingDocumentId&&row.request_sha256===hash);
    if(matched.length!==1)throw Error('Original RockDev creation receipt does not match '+recordId);
    result.set(recordId,{grade:body.gradeSystem&&body.gradeValue?{system:body.gradeSystem,value:body.gradeValue}:null,
      requestSha256:hash,legacyPayloadSha256:matched[0]!.payload_sha256});
  }
  return result;
}
