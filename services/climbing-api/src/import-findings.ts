import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {RecordIdSchema} from '../../../dist/climbing/model.js';
import {canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';
import {evaluateImportPolicy,IMPORT_FINDING_CODES,HOLDING_CODES} from './import-policy.js';

/** Findings are recomputed from the complete planned graph inside the owner's source
 * transaction, so what the table says always matches the records it describes. Only the
 * difference is written: a projection usually changes a handful of findings, and rewriting
 * all ~1,800 rows on every delivery and repair was pure delete/insert churn (WAL, full-page
 * images, dead tuples). A finding that persists keeps the time it was first noted. */
export async function refreshImportFindings(client:Pick<PoolClient,'query'>,states:ReadonlyMap<string,RecordState>){
  const {findings}=evaluateImportPolicy(states);
  if(findings.length>200_000)throw Error('Import findings exceed their bound');
  const key=(recordId:string,code:string)=>JSON.stringify([recordId,code]);
  const wanted=new Map(findings.map(f=>[key(f.recordId,f.code),{recordId:f.recordId,code:f.code,detail:f.detail,
    sourceId:states.get(f.recordId)?.record.sources[0]?.sourceId??null}]));
  const stored=(await client.query('SELECT record_id,code,detail,source_id FROM climbing.import_findings')).rows as
    {record_id:string;code:string;detail:unknown;source_id:string|null}[];
  const gone:{recordId:string;code:string}[]=[],unchanged=new Set<string>();
  for(const row of stored){
    const k=key(row.record_id,row.code),want=wanted.get(k);
    if(!want)gone.push({recordId:row.record_id,code:row.code});
    // Compare as stored: jsonb drops undefined properties that canonicalValue would render as null.
    else if(want.sourceId===row.source_id&&canonicalValue(JSON.parse(JSON.stringify(want.detail)))===canonicalValue(row.detail))unchanged.add(k);
  }
  const upserts=[...wanted].filter(([k])=>!unchanged.has(k)).map(([,row])=>row);
  for(let at=0;at<gone.length;at+=2000)await client.query(`DELETE FROM climbing.import_findings f
    USING jsonb_to_recordset($1::jsonb) d("recordId" text,code text) WHERE f.record_id=d."recordId" AND f.code=d.code`,
    [JSON.stringify(gone.slice(at,at+2000))]);
  for(let at=0;at<upserts.length;at+=2000)await client.query(`INSERT INTO climbing.import_findings(record_id,code,detail,source_id)
    SELECT r."recordId",r.code,r.detail,r."sourceId" FROM jsonb_to_recordset($1::jsonb) r("recordId" text,code text,detail jsonb,"sourceId" text)
    ON CONFLICT (record_id,code) DO UPDATE SET detail=excluded.detail,source_id=excluded.source_id`,
    [JSON.stringify(upserts.slice(at,at+2000))]);
  return findings.length;
}

export const ImportFindingsQuerySchema=z.object({
  code:z.enum(IMPORT_FINDING_CODES).optional(),sourceId:RecordIdSchema.optional(),
  limit:z.coerce.number().int().min(1).max(5000).default(1000)}).strict();
export const ImportFindingRowSchema=z.object({recordId:RecordIdSchema,kind:z.string(),name:z.string(),visibility:z.string(),
  sourceId:RecordIdSchema.nullable(),code:z.enum(IMPORT_FINDING_CODES),holding:z.boolean(),detail:z.record(z.unknown()),notedAt:z.string()}).strict();
export const ImportFindingsSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.import-findings.v1'),
  count:z.number().int().nonnegative(),findings:z.array(ImportFindingRowSchema).max(5000)}).strict();

/** One list for editors (any record they may read) and producers (their own source). */
export async function listImportFindings(db:Pick<Pool,'query'>,raw:unknown,visibilities:readonly string[]|null){
  const q=ImportFindingsQuerySchema.parse(raw);
  const rows=(await db.query(`SELECT f.record_id,f.code,f.detail,f.source_id,f.noted_at,r.state#>>'{record,kind}' kind,r.state#>>'{record,name}' name,
      r.state#>>'{record,visibility}' visibility
    FROM climbing.import_findings f JOIN climbing.records r ON r.id=f.record_id
    WHERE ($1::text IS NULL OR f.code=$1) AND ($2::text IS NULL OR f.source_id=$2)
      AND ($3::text[] IS NULL OR r.id IN(SELECT id FROM climbing.editor_readable_ids($3::text[])))
    ORDER BY f.source_id NULLS LAST,r.state#>>'{record,kind}',r.state#>>'{record,name}',f.record_id,f.code LIMIT $4`,
    [q.code??null,q.sourceId??null,visibilities?[...visibilities]:null,q.limit])).rows;
  const total=Number((await db.query(`SELECT count(*) n FROM climbing.import_findings f JOIN climbing.records r ON r.id=f.record_id
    WHERE ($1::text IS NULL OR f.code=$1) AND ($2::text IS NULL OR f.source_id=$2)
      AND ($3::text[] IS NULL OR r.id IN(SELECT id FROM climbing.editor_readable_ids($3::text[])))`,[q.code??null,q.sourceId??null,visibilities?[...visibilities]:null])).rows[0].n);
  return ImportFindingsSchema.parse({schemaVersion:1,contract:'rockexplorer.import-findings.v1',count:total,
    findings:rows.map(row=>({recordId:row.record_id,kind:row.kind,name:row.name,visibility:row.visibility,sourceId:row.source_id,code:row.code,
      holding:HOLDING_CODES.has(row.code),detail:row.detail,notedAt:new Date(row.noted_at).toISOString()}))});
}

export async function summarizeImportFindings(db:Pick<Pool,'query'>){
  const byCode=(await db.query('SELECT code,count(*)::int n FROM climbing.import_findings GROUP BY code ORDER BY code')).rows;
  const bySource=(await db.query(`SELECT source_id,code,count(*)::int n FROM climbing.import_findings GROUP BY source_id,code ORDER BY source_id,code`)).rows;
  const held=(await db.query(`SELECT r.state#>>'{record,kind}' kind,count(DISTINCT f.record_id)::int n FROM climbing.import_findings f
    JOIN climbing.records r ON r.id=f.record_id WHERE f.code=ANY($1::text[]) GROUP BY 1 ORDER BY 1`,[[...HOLDING_CODES]])).rows;
  return {byCode:Object.fromEntries(byCode.map(r=>[r.code,r.n])),heldByKind:Object.fromEntries(held.map(r=>[r.kind,r.n])),
    bySource:bySource.reduce<Record<string,Record<string,number>>>((acc,r)=>{(acc[r.source_id??'(none)']??={})[r.code]=r.n;return acc;},{})};
}
