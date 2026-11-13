import type {PoolClient} from 'pg';
import {ReviewedFactRevisionV1Schema} from '../../../dist/climbing/spatial-observations.js';
import type {z} from 'zod';

const retained=ReviewedFactRevisionV1Schema.innerType();
/** Internal view of facts already authenticated, hash-checked and validated in
 * the immutable owner ledger. Proofs and citations stay in that ledger and are
 * read by evidence endpoints; projecting the graph does not consume them. This
 * schema is never an intake or authorization boundary. */
export const SourceProjectionFactSchema=retained.pick({sourceSubjectId:true,subjectKind:true,observationId:true,revisionId:true,
  operation:true,field:true,value:true,visibility:true,uncertain:true}).extend({
  derivation:retained.shape.derivation.pick({origin:true,recipe:true,scannerDerived:true}),
  approval:retained.shape.approval.pick({kind:true}),
}).strict();
export type SourceProjectionFact=z.infer<typeof SourceProjectionFactSchema>;
export type SourceProjectionHead={sourceSystem:'CLIMBING_INGEST'|'ROCKDEV';sourceId:string;sequence:number;receivedAt:string;fact:SourceProjectionFact};
export const SOURCE_PROJECTION_FACT_LIMIT=100_000;
export const SOURCE_PROJECTION_BYTES=128*1024*1024;
export const SOURCE_PROJECTION_FACT_SQL=`jsonb_build_object(
 'sourceSubjectId',fact->'sourceSubjectId','subjectKind',fact->'subjectKind','observationId',fact->'observationId',
 'revisionId',fact->'revisionId','operation',fact->'operation','field',fact->'field','value',fact->'value',
 'visibility',fact->'visibility','uncertain',fact->'uncertain',
 'derivation',jsonb_build_object('origin',fact#>'{derivation,origin}','recipe',fact#>'{derivation,recipe}','scannerDerived',fact#>'{derivation,scannerDerived}'),
 'approval',jsonb_build_object('kind',fact#>'{approval,kind}'))`;

/** The caller holds the source-ledger transaction and climbing write lock.
 * Decode a bounded page at a time so the driver never retains a second full
 * catalogue alongside the validated projection inputs. */
export async function sourceProjectionHeads(client:Pick<PoolClient,'query'>):Promise<SourceProjectionHead[]>{
  // Check uncompressed wire bytes before the driver receives any fact page.
  // pg_column_size of a retained/toasted JSONB value is not its decoded size.
  const bound=(await client.query(`SELECT count(*)::int count,coalesce(sum(octet_length((${SOURCE_PROJECTION_FACT_SQL})::text)),0)::text bytes
    FROM climbing.current_source_facts`)).rows[0];
  if(bound.count>SOURCE_PROJECTION_FACT_LIMIT||Number(bound.bytes)>SOURCE_PROJECTION_BYTES)throw Error('Source projection exceeds its fact or decoded-byte bound');
  await client.query(`DECLARE climbing_source_projection NO SCROLL CURSOR FOR
    SELECT source_system,source_id,sequence,received_at,${SOURCE_PROJECTION_FACT_SQL} fact
    FROM climbing.current_source_facts ORDER BY sequence`);
  const heads:SourceProjectionHead[]=[];let bytes=0;
  try{
    for(;;){
      const {rows}=await client.query('FETCH FORWARD 1000 FROM climbing_source_projection');
      if(!rows.length)return heads;
      for(const row of rows){
        bytes+=Buffer.byteLength(JSON.stringify(row.fact),'utf8');
        if(heads.length>=SOURCE_PROJECTION_FACT_LIMIT||bytes>SOURCE_PROJECTION_BYTES)throw Error('Source projection exceeds its fact or decoded-byte bound');
        const fact=SourceProjectionFactSchema.parse(row.fact);row.fact=undefined;
        heads.push({sourceSystem:row.source_system as SourceProjectionHead['sourceSystem'],sourceId:row.source_id as string,
          sequence:Number(row.sequence),receivedAt:new Date(row.received_at).toISOString(),fact});
      }
    }
  }finally{await client.query('CLOSE climbing_source_projection');}
}
