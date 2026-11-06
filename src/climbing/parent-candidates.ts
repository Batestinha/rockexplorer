import {z} from 'zod';
import {ClimbingKindSchema,RecordIdSchema,RevisionSchema,PointSchema,PARENT_KINDS,type ClimbingRecord} from './model.js';
import type {ClimbingExplorerIndex} from './explorer.js';

export const ParentCandidatesQuerySchema=z.object({kind:ClimbingKindSchema,
  longitude:z.coerce.number().min(-180).max(180),latitude:z.coerce.number().min(-90).max(90),
  selectedParentPlaceId:RecordIdSchema.optional(),childPlaceId:RecordIdSchema.optional(),
  limit:z.coerce.number().int().min(1).max(500).default(100)}).strict();
const Breadcrumb=z.object({placeId:RecordIdSchema,kind:ClimbingKindSchema,name:z.string().min(1).max(240),aggregateRevision:RevisionSchema}).strict();
export const ParentCandidateSchema=Breadcrumb.extend({depth:z.number().int().min(0).max(33),
  containmentStatus:z.enum(['COVERS','OUTSIDE','UNLOCATED']),distanceMetres:z.number().nonnegative().finite().nullable(),
  breadcrumbs:z.array(Breadcrumb).min(1).max(34)}).strict();
export const ParentCandidatesSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.parent-candidates.v1'),
  childKind:ClimbingKindSchema,location:PointSchema,candidates:z.array(ParentCandidateSchema).max(500),revision:z.string(),
  recommendation:z.object({parentPlaceId:RecordIdSchema,basis:z.enum(['SELECTED_CONTEXT','DEEPEST_COVERING','NEAREST']),outsideFootprint:z.boolean()}).strict().optional(),
}).strict().superRefine((value,ctx)=>{
  if(value.recommendation&&!value.candidates.some(c=>c.placeId===value.recommendation!.parentPlaceId))ctx.addIssue({code:'custom',message:'The recommendation must be a returned parent'});
});
export type ParentMeasurement={id:string;covers:boolean;distanceMetres:number|null};
export type ParentMeasurements=(records:readonly ClimbingRecord[],point:z.infer<typeof PointSchema>)=>Promise<ParentMeasurement[]>;

/** Rank only the authorized, closed owner snapshot. Selected saved aliases are
 * resolved here; archived ancestry and a child's own subtree cannot be parents.
 * Missing geometry stays unknown and is never a fabricated nearest result. */
export async function parentCandidates(index:ClimbingExplorerIndex,raw:unknown,measure:ParentMeasurements){
  const query=ParentCandidatesQuerySchema.parse(raw),location=PointSchema.parse({type:'Point',coordinates:[query.longitude,query.latitude]}),
    child=query.childPlaceId?index.resolve(query.childPlaceId):null,selected=query.selectedParentPlaceId?index.resolve(query.selectedParentPlaceId):null;
  const eligible=[...index.records.values()].filter(record=>{
    if(query.childPlaceId&&!child||child&&index.records.get(child)!.kind!==query.kind)return false;
    if(!PARENT_KINDS[query.kind].includes(record.kind))return false;
    const path=index.item(record.id)!.path;
    return path.length<35&&!path.some(part=>part.id===child||['ARCHIVED','BUSTED'].includes(index.records.get(part.id)!.stage));
  });
  const measurements=await measure(eligible,location),byId=new Map(measurements.map(row=>[row.id,row]));
  if(byId.size!==eligible.length||measurements.length!==eligible.length)throw Error('Incomplete parent geometry result');
  const candidates=eligible.map(record=>{
    const measurement=byId.get(record.id);if(!measurement)throw Error('Missing parent geometry result');
    const path=index.item(record.id)!.path;
    return ParentCandidateSchema.parse({placeId:record.id,kind:record.kind,name:record.name,aggregateRevision:record.revision,
      depth:path.length-1,containmentStatus:measurement.distanceMetres===null?'UNLOCATED':measurement.covers?'COVERS':'OUTSIDE',
      distanceMetres:measurement.distanceMetres,breadcrumbs:path.map(part=>({placeId:part.id,kind:part.kind,name:part.name,
        aggregateRevision:index.records.get(part.id)!.revision}))});
  }).sort((a,b)=>Number(b.placeId===selected)-Number(a.placeId===selected)||
    Number(b.containmentStatus==='COVERS')-Number(a.containmentStatus==='COVERS')||
    (a.containmentStatus==='COVERS'&&b.containmentStatus==='COVERS'?b.depth-a.depth:0)||
    (a.distanceMetres??Infinity)-(b.distanceMetres??Infinity)||b.depth-a.depth||a.name.localeCompare(b.name)||a.placeId.localeCompare(b.placeId))
    .slice(0,query.limit);
  const first=candidates[0],recommended=first&&(first.placeId===selected||first.distanceMetres!==null)?first:undefined;
  return ParentCandidatesSchema.parse({schemaVersion:1,contract:'rockexplorer.parent-candidates.v1',childKind:query.kind,location,
    candidates,revision:index.revision,...(recommended?{recommendation:{parentPlaceId:recommended.placeId,
      basis:recommended.placeId===selected?'SELECTED_CONTEXT':recommended.containmentStatus==='COVERS'?'DEEPEST_COVERING':'NEAREST',
      outsideFootprint:recommended.containmentStatus!=='COVERS'}}:{})});
}
