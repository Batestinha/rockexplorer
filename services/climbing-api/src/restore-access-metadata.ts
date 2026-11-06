import type {Pool} from 'pg';
import {z} from 'zod';
import {AccessMetadataSchema} from '../../../dist/climbing/access-metadata.js';
import {ApproachRecordV3Schema} from '../../../dist/climbing/access-v3.js';
import {RockdevAccessProvenanceSchema} from '../../../dist/climbing/access-legacy.js';
import {RecordStateSchema,canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';
import {canonicalHash} from './canonical-hash.js';

type Original={payload:unknown;payload_sha256:string};
const Row=z.object({type:z.enum(['approaches','parkings']),data:z.record(z.unknown())});
const Parking=z.object({id:z.string().uuid(),geometry_revision:z.coerce.number().int().positive(),
  capacity:z.number().int().positive().nullable(),provenance:RockdevAccessProvenanceSchema,tombstoned_at:z.string().nullable()});
const relevant=['kind','name','description','parentId','sectorId','sectorIds','parkingId','segmentIds','line','pathSections',
  'characteristics','stage','approachPreference'] as const;

/** Recover exact component bases from the owner's hash-verified originals.
 * This is an operator migration, never a runtime query of an application's DB.
 * Changes since migration are retained, and their old drafts stay stale. */
export function planAccessMetadata(originals:readonly Original[],states:ReadonlyMap<string,RecordState>,baseline:ReadonlyMap<string,RecordState>){
  const proposed=new Map<string,z.infer<typeof AccessMetadataSchema>>(),skipped:{id:string;reason:string}[]=[];
  const add=(id:string,metadata:Omit<z.infer<typeof AccessMetadataSchema>,'basisRevision'>)=>{
    const current=states.get(id),before=baseline.get(id);
    if(!current||!before)throw Error('Retained access identity has no migration state');
    if(current.record.access){skipped.push({id,reason:'Owner component metadata already exists'});return;}
    const keys=current.record.kind==='PARKING'?[...relevant,'spatial' as const]:relevant;
    if(keys.some(key=>canonicalValue(current.record[key])!==canonicalValue(before.record[key]))){
      skipped.push({id,reason:'Access values changed after migration'});return;}
    const value=AccessMetadataSchema.parse({...metadata,basisRevision:current.record.revision+1}),prior=proposed.get(id);
    if(prior&&canonicalValue(prior)!==canonicalValue(value))throw Error('Retained shared component metadata conflicts');
    proposed.set(id,value);
  };
  for(const original of originals){
    if(canonicalHash(original.payload)!==original.payload_sha256)throw Error('Retained access original digest mismatch');
    const row=Row.parse(original.payload);
    if(row.type==='parkings'){
      const p=Parking.parse(row.data);add(p.id,{parking:{geometryRevision:p.geometry_revision,provenance:p.provenance,
        ...(p.capacity?{capacity:p.capacity}:{})},...(p.tombstoned_at?{retiredAt:new Date(p.tombstoned_at).toISOString()}:{})});
    }else{
      const approach=ApproachRecordV3Schema.parse(row.data.payload);
      for(const segment of approach.segments)add(segment.segmentId,{segmentRevision:segment.revision,
        ...(approach.retiredAt?{retiredAt:approach.retiredAt}:{})});
      for(const path of approach.paths){
        const {geometryRevision,notesRevision,characteristicsRevision,characteristics,exposure,distanceRating,sectorBindings}=path;
        add(path.pathId,{groupId:approach.approachId,identityRevision:approach.identityRevision,membershipRevision:approach.membershipRevision,
          path:{geometryRevision,notesRevision,characteristicsRevision,characteristics,...(exposure!==undefined?{exposure}:{}),
            ...(distanceRating!==undefined?{distanceRating}:{}),...(sectorBindings?{sectorBindings}:{})},
          ...(approach.retiredAt||path.retiredAt?{retiredAt:approach.retiredAt??path.retiredAt}:{})});
      }
    }
  }
  const changed=new Map<string,RecordState>();
  for(const [id,access] of proposed){const state=states.get(id)!;
    changed.set(id,RecordStateSchema.parse({...state,derivations:{...state.derivations,access},
      record:{...state.record,revision:state.record.revision+1,access}}));}
  const entries=[...changed.values()].sort((a,b)=>a.record.id.localeCompare(b.record.id));
  return {changed,receipt:{algorithm:1,originals:originals.length,records:entries.map(s=>({id:s.record.id,revision:s.record.revision})),
    skipped:skipped.sort((a,b)=>a.id.localeCompare(b.id)),sha256:canonicalHash(entries)}};
}

export async function restoreAccessMetadata(pool:Pool,mutationId:string,expectedSha256?:string){
  z.string().uuid().parse(mutationId);if(expectedSha256)z.string().regex(/^[a-f0-9]{64}$/u).parse(expectedSha256);
  const actor='service:rockexplorer:access-migration',db=await pool.connect();
  try{
    await db.query(expectedSha256?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL statement_timeout='30s'");
    if(expectedSha256)await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const prior=(await db.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor,mutationId])).rows[0];
    if(prior){if(expectedSha256&&prior.request_sha256!==expectedSha256)throw Error('Access migration identity conflict');
      await db.query('COMMIT');return {...prior.response,replayed:true};}
    const originals=(await db.query<Original>(`SELECT payload,payload_sha256 FROM climbing.imported_records
      WHERE origin='rockdev' AND payload->>'type' IN ('approaches','parkings') ORDER BY legacy_id LIMIT 5001`)).rows;
    if(originals.length>5000)throw Error('Access migration exceeds its original bound');
    const rows=(await db.query(`SELECT state,(SELECT c.state FROM climbing.changes c WHERE c.record_id=r.id
      AND c.actor='migration:climbing-core' ORDER BY c.sequence LIMIT 1) baseline FROM climbing.records r
      WHERE state#>>'{record,kind}' IN ('APPROACH','PATH_SEGMENT','PARKING') ORDER BY id LIMIT 10001`)).rows;
    if(rows.length>10000)throw Error('Access migration exceeds its record bound');
    const states=new Map<string,RecordState>(),baseline=new Map<string,RecordState>();
    for(const row of rows){const state=RecordStateSchema.parse(row.state);states.set(state.record.id,state);
      if(row.baseline)baseline.set(state.record.id,RecordStateSchema.parse(row.baseline));}
    const plan=planAccessMetadata(originals,states,baseline);
    if(expectedSha256){
      if(plan.receipt.sha256!==expectedSha256)throw Error('Access migration changed since its reviewed plan');
      for(const [id,state] of plan.changed){
        await db.query('UPDATE climbing.records SET revision=$2,state=$3,updated_at=clock_timestamp() WHERE id=$1',[id,state.record.revision,JSON.stringify(state)]);
        await db.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
          VALUES($1,$2,'EDIT',$3,$4,$5,$6)`,[id,state.record.revision,actor,expectedSha256,mutationId,JSON.stringify(state)]);
      }
      await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
        [actor,mutationId,expectedSha256,JSON.stringify(plan.receipt),JSON.stringify({operation:'RESTORE_ACCESS_METADATA',algorithm:1})]);
    }
    await db.query('COMMIT');return {...plan.receipt,applied:Boolean(expectedSha256),replayed:false};
  }catch(error){await db.query('ROLLBACK').catch(()=>undefined);throw error;}finally{db.release();}
}
