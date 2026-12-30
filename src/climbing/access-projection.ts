import type {ClimbingRecord} from './model.js';
import {ApproachRecordV3Schema,type ApproachRecordV3,type ApproachOwnerContextV3Schema} from './access-v3.js';
import {RockdevParkingRecordSchema} from './access-legacy.js';
import {resolveApproachPathV3} from './access-model.js';
import {RockdevSharedApproachError} from './access-errors.js';
import type {z} from 'zod';
import {approachSectorArrival,pointReachesSector} from '../map/approach-clip.js';
import {UnmappedAccessSchema} from './access-notes.js';
import {approachGeometry,shownPreferred} from './access-presentation.js';
import {fieldVerification} from './unverified.js';
import {reversedLeg,reviewedWalk,walkingState} from './walk-state.js';

export const accessGroupId=(record:ClimbingRecord)=>record.access?.groupId??record.id;
const currentMetadata=(r:ClimbingRecord)=>r.access?.basisRevision===r.revision?r.access:undefined;
export function accessOwnerContext(records:readonly ApproachRecordV3[]):z.infer<typeof ApproachOwnerContextV3Schema>[]{
  return records.flatMap(record=>record.owners.filter(owner=>!owner.retiredAt).map(owner=>({sectorId:owner.sectorId,
    approachId:record.approachId,pathId:owner.pathId,geometryRevision:record.paths.find(path=>path.pathId===owner.pathId)!.geometryRevision,
    membershipRevision:owner.membershipRevision,preferenceRevision:owner.preferenceRevision})));
}
/** A compatibility view of owner records. Its component bases are retained by
 * the owner; external generic edits invalidate the affected bases safely. */
export function projectAccess(records:readonly ClimbingRecord[],includeArchived=false){
  const all=new Map(records.map(record=>[record.id,record])),groups=new Map<string,ClimbingRecord[]>();
  // A source can describe access before it supplies a traced route. Those
  // canonical records remain in explorer/workspace evidence, but have no
  // complete path for the geometry editor to resolve yet.
  for(const record of records)if(record.kind==='APPROACH'&&record.segmentIds.length&&(includeArchived||record.stage!=='ARCHIVED')){
    // The compatibility geometry editor has no partial or reverse traversal
    // contract. Preserve such records in its unmapped list and Explorer.
    if(!walkingState(record,all).navigation||record.segmentIds.some(id=>reversedLeg(record,id)))continue;
    const id=accessGroupId(record),group=groups.get(id)??[];group.push(record);groups.set(id,group);
  }
  // A generic canonical correction can change one path's name or parking.
  // Keep that correction readable as its own group; an unrelated approach must
  // never disappear because another group's identity diverged. Existing saved
  // component bases become stale through currentMetadata, as for any edit.
  for(const [id,paths] of [...groups]){
    const partitions=new Map<string,ClimbingRecord[]>();
    for(const path of paths){const key=JSON.stringify([path.name,path.parkingId]),part=partitions.get(key)??[];
      part.push(path);partitions.set(key,part);}
    if(partitions.size<2)continue;
    const parts=[...partitions.values()].map(part=>part.sort((a,b)=>a.id.localeCompare(b.id)));
    const retained=parts.find(part=>part.some(path=>path.id===id))??
      parts.find(part=>part.some(path=>currentMetadata(path)))??parts.sort((a,b)=>a[0]!.id.localeCompare(b[0]!.id))[0]!;
    groups.set(id,retained);
    for(const part of parts)if(part!==retained)groups.set(part[0]!.id,part);
  }
  const approaches:ApproachRecordV3[]=[];
  for(const [id,paths] of groups){
    paths.sort((a,b)=>a.id.localeCompare(b.id));
    const segmentIds=[...new Set(paths.flatMap(path=>path.segmentIds))].sort();
    if(segmentIds.some(segmentId=>!all.has(segmentId)))continue;
    const segments=segmentIds.map(segmentId=>{const r=all.get(segmentId)!;
      if(r.kind!=='PATH_SEGMENT'||!r.line)throw new RockdevSharedApproachError('invalid_geometry','An approach segment is unavailable');
      return {segmentId,revision:currentMetadata(r)?.segmentRevision??r.revision,
        sections:r.pathSections??[{mode:'FREE' as const,coordinates:r.line.coordinates}],generated:r.generated,
        ...(r.stage==='ARCHIVED'&&r.access?.retiredAt?{retiredAt:r.access.retiredAt}:{})};
    });
    const first=paths[0]!,identityRevision=Math.max(...paths.map(r=>currentMetadata(r)?.identityRevision??r.revision)),
      membershipRevision=Math.max(...paths.map(r=>currentMetadata(r)?.membershipRevision??r.revision));
    const owners=paths.map(r=>({sectorId:r.sectorId!,approachId:id,pathId:r.id,
      membershipRevision:currentMetadata(r)?.membershipRevision??r.revision,preferenceTier:r.approachPreference?.tier??null,
      preferenceRevision:r.approachPreference?.revision??1,preferred:shownPreferred(r),
      ...(r.stage==='ARCHIVED'&&r.access?.retiredAt?{retiredAt:r.access.retiredAt}:{})}));
    approaches.push(ApproachRecordV3Schema.parse({approachId:id,name:first.name,parkingId:first.parkingId,identityRevision,membershipRevision,
      ...(fieldVerification(first,'name')?{unverifiedName:true}:{}),
      segments,paths:paths.map(r=>{const meta=currentMetadata(r)?.path;
        const geometryRevision=meta?.geometryRevision??r.revision;
        const resolved=resolveApproachPathV3({segments},{segmentIds:r.segmentIds,terminal:r.approachTerminal}),sector=r.sectorId?all.get(r.sectorId):undefined;
        const shape=sector?.spatial.footprint,final=resolved.coordinates.at(-1)!,bound=Boolean(shape&&pointReachesSector(shape,final));
        const sectorBindings=sector?[{sectorId:sector.id,geometryRevision:sector.revision,
          coordinate:shape&&bound&&!reviewedWalk(r)?approachSectorArrival(shape,resolved.coordinates)?.coordinate??final:final,status:bound?'BOUND':'NEEDS_REVIEW'}]:meta?.sectorBindings;
        return {pathId:r.id,segmentIds:r.segmentIds,notes:r.description,geometryRevision,
          notesRevision:meta?.notesRevision??r.revision,characteristicsRevision:meta?.characteristicsRevision??r.revision,
          ...resolved,
          ...(r.approachClassification?{classification:r.approachClassification}:{}),
          ...(r.approachMetrics?{metrics:r.approachMetrics}:{}),...(r.approachPassages?.length?{passages:r.approachPassages}:{}),
          characteristics:meta?.characteristics??r.characteristics.filter(c=>['APPROACH_SAFETY','APPROACH_STEEPNESS'].includes(c.key))
            .map(c=>({...c,geometryRevision,status:'ACTIVE',actorUserId:null,observedAt:null})),
          ...(meta?.exposure!==undefined?{exposure:meta.exposure}:{}),...(meta?.distanceRating!==undefined?{distanceRating:meta.distanceRating}:{}),
          ...(sectorBindings?{sectorBindings}:{}),
          ...(()=>{const presented=approachGeometry(r,all);
            return {...(presented?{presentedCoordinates:presented.coordinates}:{}),terminal:r.approachTerminal??null};})(),
          ...(r.obsolete?{obsolete:r.obsolete}:{}),...(r.verification?{verification:r.verification}:{}),
          ...(r.stage==='ARCHIVED'&&r.access?.retiredAt?{retiredAt:r.access.retiredAt}:{})};}),owners,
      ...(paths.every(r=>r.stage==='ARCHIVED')&&first.access?.retiredAt?{retiredAt:first.access.retiredAt}:{})}));
  }
  const parkings=records.filter(r=>r.kind==='PARKING'&&r.spatial.point&&(includeArchived||r.stage!=='ARCHIVED')).map(r=>
    RockdevParkingRecordSchema.parse({parkingId:r.id,name:r.name,...(r.parkingEstimate?{estimated:true}:{}),...(r.obsolete?{obsolete:r.obsolete}:{}),
      ...(r.verification?{verification:r.verification}:{}),location:r.spatial.point,notes:r.description,
      provenance:r.access?.parking?.provenance??{source:'UNKNOWN'},placeIds:[...new Set([...r.sectorIds,...(r.parentId?[r.parentId]:[])])],aggregateRevision:r.revision,
      geometryRevision:currentMetadata(r)?.parking?.geometryRevision??r.revision,
      ...(r.access?.parking?.capacity?{capacity:r.access.parking.capacity}:{}),
      ...(r.stage==='ARCHIVED'&&r.access?.retiredAt?{tombstonedAt:r.access.retiredAt}:{})}));
  const active=records.filter(r=>includeArchived||r.stage!=='ARCHIVED');
  const mappedPaths=new Set(approaches.flatMap(a=>a.paths.map(p=>p.pathId)));
  const description=(r:ClimbingRecord)=>({id:r.id,name:r.name,notes:r.description,
    sources:r.sources.map(({sourceId,subjectId})=>({sourceId,subjectId})),...(r.obsolete?{obsolete:r.obsolete}:{}),
    ...(r.verification?{verification:r.verification}:{})});
  const unmapped=UnmappedAccessSchema.parse({
    parkings:active.filter(r=>r.kind==='PARKING'&&!r.spatial.point).map(r=>({...description(r),placeIds:[...new Set([...r.sectorIds,...(r.parentId?[r.parentId]:[])])]})),
    approaches:active.filter(r=>r.kind==='APPROACH'&&!mappedPaths.has(r.id)).map(r=>({...description(r),sectorId:r.sectorId!,parkingId:r.parkingId,
      ...(r.sourceAccess?{estimate:r.sourceAccess}:{})})),
  });
  return {approaches,parkings,unmapped,ownerContext:accessOwnerContext(approaches)};
}

export function accessRecord(id:string,kind:ClimbingRecord['kind'],name:string,visibility:ClimbingRecord['visibility']):ClimbingRecord{
  return {id,revision:1,kind,name,description:'',parentId:null,visibility,stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null};
}
