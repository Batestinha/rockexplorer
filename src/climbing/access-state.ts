import {AccessCommandSchema,type AccessCommand} from './access-command.js';
import {ApproachMutationResponseV3Schema,type ApproachRecordV3} from './access-v3.js';
import {accessGroupId,accessRecord,projectAccess} from './access-projection.js';
import {approachComponentIdentity,approachConflict,RockdevSharedApproachError} from './access-errors.js';
import {createApproachRecordV3,editApproachIdentityV3,editApproachMembershipV3,editApproachPathV3,editApproachSegmentV3,
  retireApproachV3,connectApproachParkingV3,requireApproachOwnerContextV3} from './access-model.js';
import {joinApproachCoordinates} from './approach-network.js';
import {ClimbingRecordSchema,accessParentId,type ClimbingRecord} from './model.js';
import {canonicalJson} from '../map/canonical-json.js';
import type {z} from 'zod';
import {approachSectorArrival,pointReachesSector} from '../map/approach-clip.js';
type Response=z.infer<typeof ApproachMutationResponseV3Schema>;
const fail=(code:ConstructorParameters<typeof RockdevSharedApproachError>[0],message:string):never=>{throw new RockdevSharedApproachError(code,message);};

/** All access operations reduce one canonical graph. Applications retain only
 * transport receipts and saved drafts; no application-specific access writer is
 * involved in choosing ownership, endpoints, forks or component revisions. */
export function reduceAccessCommand(records:ReadonlyMap<string,ClimbingRecord>,raw:AccessCommand,actorId:string,now:string,
  sectorShapes:ReadonlyMap<string,ClimbingRecord['spatial']['footprint']>=new Map(),readable?:ReadonlySet<string>){
  const command=AccessCommandSchema.parse(raw),request=command.request,changed=new Map<string,ClimbingRecord>();
  const required=new Set<string>(),forkedPathIds:string[]=[];
  if(Date.parse(request.observedAt)>Date.parse(now)+30_000)fail('invalid_geometry','Observation time is in the future');
  const get=(id:string,kind?:ClimbingRecord['kind'])=>{const record=changed.get(id)??records.get(id);
    if(!record||record.stage==='ARCHIVED'||kind&&record.kind!==kind||readable&&records.has(id)&&!readable.has(id))
      return fail('resource_unavailable','The access record is unavailable');required.add(id);return record;};
  const save=(record:ClimbingRecord)=>{
    const before=records.get(record.id),{revision:_,...prior}=before??record,{revision:__,...next}=record;
    // An unchanged component is not given a new base merely because another
    // component in its editing group changed.
    const comparable=(value:typeof next)=>({...value,access:value.access?{...value.access,basisRevision:0}:undefined});
    if(before&&canonicalJson(comparable(prior))===canonicalJson(comparable(next)))return;
    record={...record,revision:(before?.revision??0)+1};
    if(record.access)record.access={...record.access,basisRevision:record.revision};
    changed.set(record.id,ClimbingRecordSchema.parse(record));
  };
  const all=()=>new Map([...records,...changed]);
  const current=()=>projectAccess([...all().values()]);
  const group=(id:string)=>{const value=current().approaches.find(a=>a.approachId===id||a.paths.some(p=>p.pathId===id))??fail('resource_not_found','Approach was not found');
    for(const path of value.paths)get(path.pathId,'APPROACH');for(const segment of value.segments)get(segment.segmentId,'PATH_SEGMENT');return value;};
  const sectors=(ids:readonly string[])=>{
    const roots=ids.map(id=>get(id));if(roots.some(r=>!['SECTOR','AREA','REGION'].includes(r.kind)))fail('invalid_place','Parking needs a Sector, Area or Region');
    const selected=new Set(ids),result:string[]=[];
    for(const record of all().values())if(record.kind==='SECTOR'&&record.stage!=='ARCHIVED'){
      let r:ClimbingRecord|undefined=record;const seen=new Set<string>();
      while(r&&!seen.has(r.id)){if(selected.has(r.id)){result.push(record.id);break;}seen.add(r.id);r=r.parentId?all().get(r.parentId):undefined;}
    }
    if(!result.length)fail('invalid_place','Parking needs at least one active Sector');return result.sort();
  };
  const endpoint=(record:ApproachRecordV3,previous?:ApproachRecordV3)=>{
    const parking=record.parkingId?get(record.parkingId,'PARKING'):undefined;
    for(const owner of record.owners.filter(o=>!o.retiredAt)){
      const sector=get(owner.sectorId,'SECTOR'),path=record.paths.find(p=>p.pathId===owner.pathId)!;
      const old=previous?.paths.find(p=>p.pathId===path.pathId),unchanged=old&&canonicalJson(old.coordinates)===canonicalJson(path.coordinates)&&
        previous?.owners.some(o=>o.sectorId===owner.sectorId&&o.pathId===owner.pathId);
      if(parking&&(!parking.sectorIds.includes(sector.id)||!parking.spatial.point||
        canonicalJson(path.coordinates[0])!==canonicalJson(parking.spatial.point.coordinates)&&
          !(unchanged&&previous?.parkingId===record.parkingId)))
        fail('invalid_endpoint','Every complete path must start at its parking and that parking must serve its Sector');
      const final=path.coordinates.at(-1)!;
      const shape=sectorShapes.get(sector.id)??sector.spatial.footprint,bound=shape&&pointReachesSector(shape,final);
      if(!bound&&!unchanged)fail('invalid_endpoint','Finish each approach inside its owning Sector or on its boundary');
      const arrival=shape&&bound?approachSectorArrival(shape,path.coordinates)?.coordinate??final:final;
      path.sectorBindings=[{sectorId:sector.id,geometryRevision:sector.revision,coordinate:arrival,status:bound?'BOUND':'NEEDS_REVIEW'}];
    }
  };
  const persist=(record:ApproachRecordV3,previous?:ApproachRecordV3)=>{
    // One physical path can serve several Sectors. Each association receives
    // its own canonical identity while retaining the shared segment geometry.
    // Preserve the existing association's identity when adding another owner.
    for(const path of [...record.paths]){
      const owners=record.owners.filter(o=>o.pathId===path.pathId&&!o.retiredAt).sort((a,b)=>a.sectorId.localeCompare(b.sectorId));
      if(owners.length<2)continue;
      const retained=owners.find(o=>previous?.owners.some(p=>p.pathId===path.pathId&&p.sectorId===o.sectorId))??owners[0]!;
      for(const owner of owners)if(owner!==retained){
        const id=approachComponentIdentity(request.mutationId,`path-owner:${record.approachId}:${path.pathId}:${owner.sectorId}`);
        if(records.has(id)||record.paths.some(p=>p.pathId===id))fail('idempotency_conflict','A fork identity already exists');
        owner.pathId=id;record.paths.push({...structuredClone(path),pathId:id});forkedPathIds.push(id);
      }
    }
    if(record.paths.length>128)fail('invalid_membership','Choose fewer complete Sector paths');
    const used=new Set(record.paths.flatMap(path=>path.segmentIds));
    if(!record.retiredAt)endpoint(record,previous);
    for(const segment of record.segments.filter(s=>used.has(s.segmentId))){
      const before=records.get(segment.segmentId);
      if(before&&before.kind!=='PATH_SEGMENT')fail('idempotency_conflict','A segment identity belongs to another record');
      const owners=record.owners.filter(owner=>record.paths.find(path=>path.pathId===owner.pathId)?.segmentIds.includes(segment.segmentId));
      const visibility=owners.map(owner=>get(owner.sectorId,'SECTOR').visibility).sort((a,b)=>['PUBLIC','MEMBERS','PRIVATE'].indexOf(b)-['PUBLIC','MEMBERS','PRIVATE'].indexOf(a))[0]!;
      const r=before??accessRecord(segment.segmentId,'PATH_SEGMENT',record.name??'Approach segment',visibility);
      save({...r,line:{type:'LineString',coordinates:joinApproachCoordinates(segment.sections.map(section=>section.coordinates))},
        pathSections:segment.sections,access:{...r.access,basisRevision:r.revision,segmentRevision:segment.revision}});
    }
    for(const path of record.paths){
      const owners=record.owners.filter(owner=>owner.pathId===path.pathId&&!owner.retiredAt);
      if(owners.length!==1&&!record.retiredAt)fail('invalid_membership','Each complete approach path needs exactly one Sector');
      const owner=owners[0]??record.owners.find(owner=>owner.pathId===path.pathId)!;
      const sector=get(owner.sectorId,'SECTOR'),before=records.get(path.pathId);
      if(before&&before.kind!=='APPROACH')fail('idempotency_conflict','A path identity belongs to another record');
      const r=before??accessRecord(path.pathId,'APPROACH',record.name??`Approach · ${sector.name}`,sector.visibility);
      const {geometryRevision,notesRevision,characteristicsRevision,characteristics,exposure,distanceRating,sectorBindings}=path;
      // A complete approach leads to its sector and lives beside it, under the sector's area or region.
      save({...r,name:record.name??`Approach · ${sector.name}`,parentId:accessParentId(sector.id,id=>all().get(id)),sectorId:sector.id,parkingId:record.parkingId,
        segmentIds:path.segmentIds,description:path.notes,stage:record.retiredAt?'ARCHIVED':r.stage,
        characteristics:characteristics.filter(c=>c.status==='ACTIVE'&&c.geometryRevision===geometryRevision)
          .map(({key,valueSchemaVersion,value})=>({key,valueSchemaVersion,value})),
        approachPreference:{preferred:owner.preferred,tier:owner.preferenceTier,revision:owner.preferenceRevision},
        access:{basisRevision:r.revision,groupId:record.approachId,identityRevision:record.identityRevision,membershipRevision:record.membershipRevision,
          path:{geometryRevision,notesRevision,characteristicsRevision,characteristics,...(exposure!==undefined?{exposure}:{}),
            ...(distanceRating!==undefined?{distanceRating}:{}),...(sectorBindings?{sectorBindings}:{})},
          ...(record.retiredAt?{retiredAt:record.retiredAt}:{})}});
    }
    for(const old of previous?.paths??[])if(!record.paths.some(path=>path.pathId===old.pathId)){
      const r=get(old.pathId,'APPROACH');save({...r,stage:'ARCHIVED',access:{...r.access,basisRevision:r.revision,retiredAt:now}});
    }
  };
  const response=(resourceKind:Response['resourceKind'],resourceId:string,revisions:Record<string,number>):Response=>({schemaVersion:3,
    contract:'topomare.rockdev.access.v3',mutationId:request.mutationId,resourceKind,resourceId,revisions,replayed:false});
  const pathRevisions=(record:ApproachRecordV3)=>Object.fromEntries(record.paths.flatMap(path=>[
    [`geometry:${path.pathId}`,path.geometryRevision],[`notes:${path.pathId}`,path.notesRevision],[`characteristics:${path.pathId}`,path.characteristicsRevision]]));
  let result:Response;
  if(command.operation==='CREATE'){
    const r=command.request;
    if(r.legacyRoute)fail('resource_unavailable','Historical reassignment requires the retained original route');
    if([...records.values()].some(record=>record.id===r.approachId||accessGroupId(record)===r.approachId)||
      [...r.paths.map(p=>p.pathId),...r.segments.map(s=>s.segmentId)].some(id=>records.has(id)))fail('idempotency_conflict','An access identity already exists');
    const next=createApproachRecordV3(actorId,r);persist(next);result=response('APPROACH',r.approachId,{identity:1,membership:1});
  }else if(command.operation==='CREATE_PARKING'||command.operation==='UPDATE_PARKING'){
    const r=command.request,id=command.operation==='CREATE_PARKING'?command.request.parkingId:command.id;
    const before=command.operation==='UPDATE_PARKING'?get(id,'PARKING'):undefined;
    if(command.operation==='CREATE_PARKING'&&records.has(id))fail('idempotency_conflict','Parking identity already exists');
    if(command.operation==='UPDATE_PARKING'&&before!.revision!==command.request.expectedRevision)approachConflict('Parking changed; compare the saved draft');
    const sectorIds=sectors(r.placeIds),visibility=sectorIds.map(id=>get(id).visibility).sort((a,b)=>['PUBLIC','MEMBERS','PRIVATE'].indexOf(b)-['PUBLIC','MEMBERS','PRIVATE'].indexOf(a))[0]!;
    const old=before??accessRecord(id,'PARKING',r.name??`Parking · ${get(sectorIds[0]!).name}`,visibility);
    const moved=canonicalJson(old.spatial.point)!==canonicalJson(r.location),relinked=canonicalJson(old.sectorIds)!==canonicalJson(sectorIds);
    const affected=current().approaches.filter(a=>a.parkingId===id);
    if(command.operation==='UPDATE_PARKING'&&(moved||relinked))for(const a of affected)
      requireApproachOwnerContextV3(a,a.owners,command.request.ownerContext,true);
    const geometry=(old.access?.basisRevision===old.revision?old.access.parking?.geometryRevision:undefined)??old.revision;
    save({...old,name:r.name??old.name,description:r.notes??'',sectorIds,spatial:{...old.spatial,point:r.location,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
      access:{basisRevision:old.revision,parking:{geometryRevision:before?geometry+(moved?1:0):1,provenance:r.provenance,...(r.capacity?{capacity:r.capacity}:{})}}});
    for(const a of affected){const next=moved?connectApproachParkingV3(a,a.paths.map(p=>p.pathId),r.location.coordinates,
      pathId=>approachComponentIdentity(r.mutationId,`parking:${a.approachId}:${pathId}`)):a;persist(next,a);}
    result=response('PARKING',id,{parking:changed.get(id)?.revision??before!.revision,geometry:before?geometry+(moved?1:0):1});
  }else if(command.operation==='RETIRE_PARKING'){
    const before=get(command.id,'PARKING');if(before.revision!==command.request.expectedRevision)approachConflict('Parking changed');
    if(current().approaches.some(a=>a.parkingId===before.id))fail('dependent_approaches','Retire or reassign active approaches first');
    save({...before,stage:'ARCHIVED',access:{...before.access,basisRevision:before.revision,retiredAt:now}});
    result=response('PARKING',before.id,{parking:before.revision+1});
  }else if(command.operation==='PREFERENCES'){
    const sector=get(command.id,'SECTOR'),r=command.request,revision=sector.access?.preferenceRevision??Math.max(1,...[...records.values()]
      .filter(p=>p.kind==='APPROACH'&&p.sectorId===sector.id).map(p=>p.approachPreference?.revision??1));
    if(revision!==r.expectedRevision)approachConflict('Sector preferences changed');
    const owned=current().approaches.flatMap(a=>a.owners.filter(o=>o.sectorId===sector.id).map(o=>({approachId:a.approachId,pathId:o.pathId})));
    const keys=(values:{approachId:string;pathId:string}[])=>values.map(v=>v.approachId+':'+v.pathId).sort();
    if(canonicalJson(keys(owned))!==canonicalJson(keys(r.preferences)))fail('invalid_membership','Review every current path in this Sector');
    const minimum=Math.min(...r.preferences.flatMap(p=>p.tier===null?[]:[p.tier]));
    for(const pref of r.preferences){const before=get(pref.pathId,'APPROACH');save({...before,approachPreference:{tier:pref.tier,
      preferred:pref.tier===minimum,revision:revision+1},access:{...before.access,basisRevision:before.revision}});}
    save({...sector,access:{...sector.access,basisRevision:sector.revision,preferenceRevision:revision+1}});
    result=response('PREFERENCES',sector.id,{preference:revision+1});
  }else{
    const before=group(command.id);let next:ApproachRecordV3;
    if(command.operation==='IDENTITY'){
      next=editApproachIdentityV3(before,command.request);
      if(next.parkingId&&next.parkingId!==before.parkingId){const point=get(next.parkingId,'PARKING').spatial.point;
        if(!point)fail('invalid_endpoint','Parking has no retained position');
        next=connectApproachParkingV3(next,next.paths.map(p=>p.pathId),point!.coordinates,
          pathId=>approachComponentIdentity(request.mutationId,`parking:${next.approachId}:${pathId}`));}
      result=response('APPROACH',before.approachId,{identity:next.identityRevision,membership:next.membershipRevision});
    }else if(command.operation==='SEGMENT'){
      const edited=editApproachSegmentV3(before,command.segmentId,command.request);next=edited.record;
      let forkedSegmentId=edited.forkedSegmentId;
      if(!forkedSegmentId&&[...records.values()].some(r=>r.kind==='APPROACH'&&r.stage!=='ARCHIVED'&&
        !before.paths.some(path=>path.pathId===r.id)&&r.segmentIds.includes(command.segmentId))){
        forkedSegmentId=approachComponentIdentity(request.mutationId,`segment-group:${before.approachId}:${command.segmentId}`);
        const segment=next.segments.find(s=>s.segmentId===command.segmentId)!;
        segment.segmentId=forkedSegmentId;segment.revision=1;
        for(const path of next.paths)path.segmentIds=path.segmentIds.map(id=>id===command.segmentId?forkedSegmentId!:id);
      }
      result={...response('SEGMENT',command.segmentId,pathRevisions(next)),...(forkedSegmentId?{forkedSegmentId}:{}),
        ...(edited.forkedPathIds.length?{forkedPathIds:edited.forkedPathIds}:{})};
    }else if(command.operation==='PATH'){
      const edited=editApproachPathV3(before,command.pathId,actorId,command.request);next=edited.record;
      result={...response('PATH',edited.pathId,pathRevisions(next)),...(edited.forkedPathId?{forkedPathId:edited.forkedPathId,forkedPathIds:[edited.forkedPathId]}:{})};
    }else if(command.operation==='OWNERS'){
      next=editApproachMembershipV3(before,actorId,command.request);result=response('OWNERS',before.approachId,{membership:next.membershipRevision});
    }else{
      next=retireApproachV3(before,command.request,now);result=response('APPROACH',before.approachId,{identity:next.identityRevision,membership:next.membershipRevision});
    }
    persist(next,before);
  }
  if(changed.size>5000)fail('invalid_membership','Access operation exceeds its bounded graph');
  if(forkedPathIds.length)result={...result,forkedPathIds:[...new Set([...result.forkedPathIds??[],...forkedPathIds])]};
  return {changed,required,result:ApproachMutationResponseV3Schema.parse(result)};
}
