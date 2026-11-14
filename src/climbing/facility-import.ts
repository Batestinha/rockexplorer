import {currentDevelopmentStage} from './retired-stage.js';
import {z} from 'zod';
import {ClimbingRecordSchema} from './model.js';
import {canonicalValue,contribute,newSourceRecord,type RecordState,type Contribution} from './record-state.js';

/** A reviewed manifest is explicit about identities and evidence. It contains
 * no inferred name/coordinate merges, and never makes a board a second venue. */
export const FacilityImportSchema=z.object({schemaVersion:z.literal(1),reviewedAt:z.string().datetime({offset:true}),
 entries:z.array(z.object({revision:z.number().int().positive(),record:z.preprocess(raw=>raw&&typeof raw==='object'&&!Array.isArray(raw)?{...raw,stage:currentDevelopmentStage((raw as {stage?:unknown}).stage)}:raw,ClimbingRecordSchema).refine(r=>r.kind==='CLIMBING_FACILITY'&&r.parentId===null&&!r.generated&&r.sources.length===0&&r.establishment.length===0&&r.media.length===0,
  'A directory entry must be a standalone facility with linked web evidence')}).strict()).min(1).max(500),
}).strict().superRefine((manifest,ctx)=>{
 const ids=new Set<string>(),external=new Set<string>();
 for(const {record} of manifest.entries){
  if(ids.has(record.id))ctx.addIssue({code:'custom',message:'Duplicate venue identity'});ids.add(record.id);
  for(const alias of facilityAliases(record)){
   if(external.has(alias))ctx.addIssue({code:'custom',message:'A source identity cannot belong to two venues'});external.add(alias);
  }
  if(!record.spatial.point||!record.facility?.references.length)
   ctx.addIssue({code:'custom',message:'Directory facilities need a position and source; unknown verification remains due'});
 }
});
export function facilityAliases(record:{facility?:{externalIds:readonly {source:string;id:string}[]}|undefined}){
 return record.facility?.externalIds.map(ref=>'facility:'+ref.source+':'+encodeURIComponent(ref.id))??[];
}
export function planFacilityImport(raw:unknown,existing:ReadonlyMap<string,RecordState>,aliases:ReadonlyMap<string,string>){
 const manifest=FacilityImportSchema.parse(raw);
 const entries=manifest.entries.map(entry=>{
  const {id,revision:_revision,...fields}=entry.record,links=facilityAliases(entry.record),before=existing.get(id);
  if(aliases.has(id)&&aliases.get(id)!==id)throw Error('Venue identity was merged; review its explicit target: '+id);
  if(before&&before.record.kind!=='CLIMBING_FACILITY')throw Error('The venue identity belongs to another kind');
  for(const alias of links)if(aliases.has(alias)&&aliases.get(alias)!==id)throw Error('Source identity already linked to another venue: '+alias);
  const contribution:Contribution={key:'reviewed-facilities:'+id,revision:entry.revision,withdrawn:false,fields,claimIds:[]};
  const previous=before?.contributions.find(c=>c.key===contribution.key);
  const unchanged=previous&&canonicalValue(previous)===canonicalValue(contribution);
  const after=before?contribute(before,contribution):newSourceRecord(id,contribution);
  return {id,name:after.record.name,contribution,aliases:links,after,
   outcome:unchanged?'UNCHANGED' as const:before?'UPDATED' as const:'CREATED' as const};
 });
 return {manifest,entries};
}

/** OSM is discovery evidence. Neither a sport tag nor an indoor tag establishes
 * public access. Semicolon lists are common on multi-sport facilities. */
export function osmFacilityCandidate(tags:Readonly<Record<string,string>>):boolean{
 const sports=(tags.sport??'').split(';').map(value=>value.trim());
 const climbing=sports.includes('climbing')||tags['climbing:boulder']==='yes'||tags['climbing:toprope']==='yes'||tags['climbing:sport']==='yes';
 return climbing&&(tags.indoor==='yes'||['sports_centre','sports_hall','fitness_centre'].includes(tags.leisure??'')||tags.climbing==='gym');
}
