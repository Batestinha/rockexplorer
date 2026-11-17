import {z} from 'zod';
import {RecordIdSchema,RevisionSchema,type ClimbingRecord} from './model.js';
import {MediaProviderSchema} from './media.js';

export const PhotoOrderCommandSchema=z.object({operation:z.literal('PHOTO_ORDER'),id:RecordIdSchema,
  expectedRevision:RevisionSchema,provider:MediaProviderSchema,
  photoIds:z.array(RecordIdSchema).max(4096).refine(ids=>new Set(ids).size===ids.length,'Photos must be unique'),
}).strict();
export function orderedPhotos(place:ClimbingRecord,ids:readonly string[]){
  const order=place.presentation?.mediaOrder??[],position=(id:string)=>{const index=order.indexOf(id);return index<0?Number.MAX_SAFE_INTEGER:index;};
  return [...ids].sort((a,b)=>position(a)-position(b)||a.localeCompare(b));
}

export const NativeTopoPhotoSchema=z.object({photoId:z.string().uuid(),drawingId:z.string().uuid().nullable(),
  lines:z.array(z.object({lineId:z.string().uuid(),problemId:RecordIdSchema,stableCode:z.string().min(1),revision:z.number().int().positive().safe()}).strict()).max(4096),
}).strict();
export type NativeTopoPhoto=z.infer<typeof NativeTopoPhotoSchema>;
/** Media associations never change physical parentage or climbing discipline. */
export function canHostClimbMedia(place:ClimbingRecord,climb:ClimbingRecord){
  return ['PROBLEM','ROUTE','PITCH'].includes(climb.kind)&&(
    climb.parentId===place.id||place.kind==='ROUTE'&&Boolean(place.route?.pitchIds.includes(climb.id))||
    ['SECTOR','AREA','REGION'].includes(place.kind)&&[climb.climb?.sectorId,climb.climb?.areaId,climb.climb?.regionId].includes(place.id));
}
/** The owner defines photo and route order; the native renderer supplies only
 * immutable layer identities. A generation is a rendering receipt, not a
 * second climbing revision. Its hash excludes unrelated place/media changes. */
export function topoNumberingPlan(place:ClimbingRecord,raw:readonly NativeTopoPhoto[],problems:readonly ClimbingRecord[]){
  const photos=z.array(NativeTopoPhotoSchema).max(4096).parse(raw),byId=new Map(problems.map(problem=>[problem.id,problem]));
  if(!['BOULDER','CLIFF','ROUTE','SECTOR','AREA','REGION'].includes(place.kind)||problems.some(p=>!canHostClimbMedia(place,p)))throw Error('Invalid topo owner');
  const order=orderedPhotos(place,photos.map(photo=>photo.photoId));
  photos.sort((a,b)=>order.indexOf(a.photoId)-order.indexOf(b.photoId));
  const drawn=new Set<string>();
  const rendered=photos.map(photo=>{
    const lines=photo.lines.filter(line=>{const problem=byId.get(line.problemId);if(!problem)throw Error('Native line has no owner problem');return problem.stage!=='ARCHIVED';})
      .sort((a,b)=>a.stableCode.localeCompare(b.stableCode)||a.lineId.localeCompare(b.lineId));
    if(lines.length&&!photo.drawingId)throw Error('A line needs a drawing');
    for(const line of lines)drawn.add(line.problemId);
    const result={photoId:photo.photoId,drawingId:photo.drawingId,problemIds:lines.map(line=>line.lineId),
      ownerProblemIds:lines.map(line=>line.problemId),offset:0};
    return result;
  });
  const undrawn=problems.filter(problem=>problem.stage!=='ARCHIVED'&&!drawn.has(problem.id)).map(problem=>problem.id).sort();
  return {placeId:place.id,photos:rendered,undrawn};
}

/** The guide's own numbers, when the guide numbers every problem on the boulder and no two alike.
 * One problem without a printed number (one a person added, say) keeps the whole boulder sequential,
 * so a printed "3" and a counted 3 never meet on one boulder. */
export function printedLabels(problems:readonly ClimbingRecord[]):Record<string,string>|undefined{
  const live=problems.filter(problem=>problem.stage!=='ARCHIVED');
  if(!live.length||live.some(problem=>!problem.printedLabel))return undefined;
  const labels=live.map(problem=>problem.printedLabel!.trim());
  if(new Set(labels).size!==labels.length)return undefined;
  return Object.fromEntries(live.map((problem,index)=>[problem.id,labels[index]!]).sort(([a],[b])=>a!.localeCompare(b!)));
}
