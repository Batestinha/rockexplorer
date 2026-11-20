import {unnamedApproachName} from './unnamed-approaches.js';
import {currentDevelopmentStage} from '../../../dist/climbing/retired-stage.js';
import {z} from 'zod';
import {normalizeGrade} from '../../../dist/climbing/grade-normalize.js';
import {ClimbingRecordSchema,PointSchema,PolygonSchema,accessParentId,type ClimbingRecord,type RecordFields} from '../../../dist/climbing/model.js';
import {CharacteristicMutationValueSchema} from '../../../dist/climbing/characteristics.js';
import {RecordStateSchema,canonicalValue,resolveRecordState,replaceRecordReferences,newSourceRecord,type RecordState,type Contribution} from '../../../dist/climbing/record-state.js';
import {SourceSpatialObservationV1Schema,ReviewedFactRevisionV1Schema} from '../../../dist/climbing/spatial-observations.js';
import {sourceSubjectPlace} from '../../../dist/source-subject.js';
import {TopoPresentationSchema} from '../../../dist/model.js';
import {ApproachSectionSchema,joinApproachCoordinates} from '../../../dist/climbing/approach-network.js';
import {planBackfill,type ClimbingSnapshot} from './backfill.js';
import {canonicalHash as hash} from './canonical-hash.js';
import {planSourceProjection,type SourceHead} from './source-projection.js';
import {GroupingPolicySchema} from '../../../dist/climbing/grouping.js';
import {completePhysicalHierarchy} from './physical-hierarchy.js';
const fontValue=(value:unknown)=>typeof value==='string'&&value?normalizeGrade({system:'UNSPECIFIED',value}).value:value??null;

// These are the operator's immutable, owner-produced exports, not an application
// database connection or a new runtime transport. Every input row is retained.
type Data=Record<string,any>;
type Export={application:'rockdev'|'rockdb';header:Data;rows:{type:string;data:Data}[]};
type Entry=ClimbingSnapshot['entries'][number];
type Original=Entry['originals'][number];
const uuid=(identity:string)=>{const h=hash(identity);return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;};
const sourceKey=(source:string,subject:string)=>source+':'+subject;
const fields=({id:_id,revision:_revision,...value}:ClimbingRecord):RecordFields=>value;
const byId=(rows:Data[],key='id')=>new Map(rows.map(row=>[String(row[key]),row]));
const point=(v:unknown)=>v==null?null:PointSchema.parse(v);
const polygon=(v:unknown)=>v==null?null:PolygonSchema.parse(v);
const stage=(value:unknown):ClimbingRecord['stage']=>ClimbingRecordSchema.innerType().shape.stage.parse(currentDevelopmentStage(value??'DEVELOPMENT_STARTED'));
const revision=(...values:unknown[])=>Math.max(1,...values.filter(v=>v!=null).map(v=>z.coerce.number().int().nonnegative().safe().parse(v)));
const base=(id:string,kind:ClimbingRecord['kind'],name:string):ClimbingRecord=>({id,kind,name,revision:1,description:'',parentId:null,
  visibility:'PUBLIC',stage:'DEVELOPMENT_STARTED',generated:false,
  spatial:{point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});

export function parseLegacyExport(text:string,application:Export['application']):Export{
  return parseLegacyLines(text.split('\n'),application);
}
export function parseLegacyLines(lines:Iterable<string>,application:Export['application']):Export{
  const rows:Export['rows']=[];let header:Data|undefined;
  for(const line of lines){if(!line.trim())continue;
    const value=z.object({type:z.string().min(1),data:z.record(z.unknown()).optional()}).passthrough().parse(JSON.parse(line));
    if(value.type==='header'){
      if(header||rows.length)throw Error('An export must have exactly one leading header');
      header=z.object({type:z.literal('header'),application:z.literal(application),capturedAt:z.string(),watermark:z.string().min(1)}).passthrough().parse(value);
    }else{if(!header||!value.data)throw Error('Malformed export row');rows.push({type:value.type,data:value.data});}
    if(rows.length>200000)throw Error('Legacy export exceeds its row bound');
  }
  if(!header)throw Error('Missing export header');return {application,header,rows};
}

function originalId(type:string,data:Data):string{
  if(type==='header')return 'header';
  if(['bindings','areaAliases'].includes(type))return `${type}:${data.source_id}:${data.source_subject_id}`;
  if(type==='characteristics')return `${type}:${data.subject_id}:${data.key}`;
  if(type==='parkingLinks')return `${type}:${data.parking_id}:${data.place_id}`;
  if(type==='positionEvidence')return `${type}:${data.place_id}:${data.geometry_revision}`;
  if(type==='places')return `${type}:${data.audience}:${data.id}`;
  if(type==='facts')return `${type}:${data.source_id}:${data.revision_id}`;
  if(type==='heads')return `${type}:${data.source_id}:${data.observation_id}`;
  const key=({numbering:'boulder_id',photoOrders:'boulder_id',problemNumbers:'problem_id',presentedRevisions:'drawing_document_id',
    readiness:'place_id',labels:'source_id',projection:'singleton',groupingPolicies:'revision'} as Record<string,string>)[type]??'id';
  if(data[key]==null)throw Error('Missing legacy row identity for '+type);return type+':'+String(data[key]);
}

/** Identity is inherited from explicit bindings or a stable source identity.
 * No proximity, name similarity or generated outline is migration evidence. */
export function convertLegacyExports(rockdev:Export,rockdb:Export,snapshotId:string){
  if(rockdev.application!=='rockdev'||rockdb.application!=='rockdb')throw Error('Invalid export owners');
  const rd=(type:string)=>rockdev.rows.filter(r=>r.type===type).map(r=>r.data);
  const db=(type:string)=>rockdb.rows.filter(r=>r.type===type).map(r=>r.data);
  const entries=new Map<string,Entry>(),sourceIds=new Map<string,string>(),owners=new Map<string,string>(),redirects=new Map<string,string>();
  const bindings=rd('bindings'),containers=byId(rd('containers')),boulders=byId(rd('boulders')),
    problems=byId(rd('problems')),lines=byId(rd('topoLines')),drawings=byId(rd('drawings')),
    photos=byId(rd('photos')),submissions=byId(rd('photoSubmissions')),media=byId(rd('media')),
    drawingRevisions=byId(rd('drawingRevisions')),presented=byId(rd('presentedRevisions'),'drawing_document_id');
  const nativeIds=new Set([...containers.keys(),...boulders.keys(),...problems.keys(),...lines.keys(),...rd('landmarks').map(r=>r.id)]);
  const numbers=byId(rd('problemNumbers'),'problem_id');
  const bind=(key:string,id:string)=>{
    if(sourceIds.has(key)&&sourceIds.get(key)!==id)throw Error('Ambiguous source binding');sourceIds.set(key,id);
  };
  for(const row of bindings)bind(sourceKey(row.source_id,row.source_subject_id),row.record_id);
  // The exporting owner explicitly gives these aliases precedence over retired
  // bindings. Preserve that recorded decision, never infer a merge by distance.
  for(const row of rd('areaAliases')){
    const key=sourceKey(row.source_id,row.source_subject_id),previous=sourceIds.get(key),target=row.record_id??row.id;
    if(previous&&previous!==target){const old=containers.get(previous)??boulders.get(previous),binding=bindings.find(b=>b.record_id===previous);
      if(old&&!old.tombstoned_at&&!old.archived_at&&!old.catalog_archived_at&&!binding?.withdrawn_at)throw Error('An explicit alias conflicts with an active native record');
      redirects.set(previous,target);
    }
    sourceIds.set(key,target);
  }
  // A landmark is an independent leaf. Old area aliases describe its former
  // containing place; redirecting that area's own ID would steal its siblings.
  for(const row of rd('landmarks')){sourceIds.set(sourceKey(row.source_id,row.source_subject_id),row.id);redirects.delete(row.id);}
  const redirected=(id:string)=>{const seen=new Set<string>();while(redirects.has(id)){if(seen.has(id))throw Error('Legacy alias cycle');seen.add(id);id=redirects.get(id)!;}return id;};
  for(const [key,id] of sourceIds)sourceIds.set(key,redirected(id));
  for(const place of db('places')){
    const known=new Set<string>((place.subjects as Data[]).map(s=>sourceIds.get(sourceKey(s.sourceId,s.subjectId))).filter((v):v is string=>Boolean(v)));
    if(known.size>1)throw Error('A legacy source place has conflicting native identities');
    const id=[...known][0]??uuid('climbing-source:'+place.id);
    bind(place.id,id);for(const subject of place.subjects)bind(sourceKey(subject.sourceId,subject.subjectId),id);
  }
  const facts=db('facts'),factByRevision=new Map(facts.map(f=>[sourceKey(f.source_id,f.revision_id),f]));
  const current=new Map<string,Data[]>();
  for(const head of db('heads')){
    const fact=factByRevision.get(sourceKey(head.source_id,head.revision_id));if(!fact)throw Error('A fact head has no retained revision');
    const key=sourceKey(fact.source_id,fact.source_subject_id);const group=current.get(key)??[];group.push(fact);current.set(key,group);
  }
  for(const fact of facts){const key=sourceKey(fact.source_id,fact.source_subject_id);if(!sourceIds.has(key))bind(key,uuid('climbing-source:'+key));}
  const add=(record:ClimbingRecord,derivedFrom:Entry['derivedFrom']=[])=>{
    if(entries.has(record.id))throw Error('Duplicate canonical identity during conversion');
    const entry:Entry={state:{record,createdByHuman:true,contributions:[],corrections:{}},aliases:[],originals:[],derivedFrom};
    entries.set(record.id,entry);return entry;
  };
  for(const row of containers.values()){
    const record={...base(row.id,row.kind,row.name),revision:revision(row.aggregate_revision),parentId:row.parent_id,
      description:row.notes??'',stage:row.tombstoned_at||row.catalog_archived_at?'ARCHIVED' as const:stage(row.lifecycle),
      generated:row.grouping_mode==='AUTOMATIC',...(['REGION','AREA','SECTOR'].includes(row.kind)?{
        grouping:{membership:row.source_kind==='CATALOG'?'EXPLICIT' as const:row.grouping_mode==='AUTOMATIC'?'AUTOMATIC' as const:'EXPLICIT' as const,
          nameComponents:Array.isArray(row.name_components)?row.name_components:[]}}:{})};
    record.spatial.point=point(row.label_point);record.spatial.footprint=polygon(row.footprint);add(record);
  }
  for(const row of boulders.values()){
    const record={...base(row.id,row.feature_kind??'BOULDER',row.name),revision:revision(row.aggregate_revision),parentId:row.parent_place_id,
      description:row.notes??'',stage:row.tombstoned_at||row.archived_at?'ARCHIVED' as const:stage(row.standalone_lifecycle),
      generated:row.creation_origin==='DETECTOR'||Boolean(row.originating_candidate_id),
      grouping:{membership:row.membership_mode==='AUTOMATIC'?'AUTOMATIC' as const:'EXPLICIT' as const,nameComponents:[]}};
    record.spatial.point=point(row.location);
    if(typeof row.horizontal_uncertainty_metres==='number')record.spatial.horizontalUncertaintyMetres=row.horizontal_uncertainty_metres;
    add(record);
  }
  for(const row of rd('landmarks')){
    const record={...base(row.id,'PLACE',row.name),revision:revision(row.sequence),parentId:row.parent_record_id,description:row.description??'',
      stage:row.withdrawn_at?'ARCHIVED' as const:'DEVELOPMENT_ADVANCED' as const};record.spatial.point=point(row.location);
    const prior=entries.get(row.id);
    if(prior){if(prior.state.record.stage!=='ARCHIVED')throw Error('A landmark collides with an active native container');prior.state.record=record;}
    else add(record);
  }
  const boulderForPhoto=(id:string)=>{const photo=photos.get(id),submission=photo&&submissions.get(photo.submission_id);return submission?.boulder_id as string|undefined;};
  for(const id of new Set([...problems.keys(),...lines.keys()])){
    const undrawn=problems.get(id),line=lines.get(id),drawing=line&&drawings.get(line.drawing_document_id);
    const parent=drawing?boulderForPhoto(drawing.photo_id):undrawn?.boulder_id??undrawn?.container_place_id;
    if(!parent)throw Error('A problem has no retained owner');
    const activeLine=line&&!line.archived_at&&line.state==='ACTIVE';
    const record={...base(id,'PROBLEM',(activeLine?line.problem_name?.trim():undrawn?.name?.trim())||undrawn?.name?.trim()||
      (numbers.has(id)?`Problem ${numbers.get(id)!.number}`:'Unnamed problem')),
      parentId:parent,revision:revision(undrawn?.revision,line?.metadata_revision,line?.lifecycle_revision),
      description:(activeLine?line.description:undrawn?.description)??'',
      stage:(!activeLine&&(!undrawn||undrawn.archived_at))?'ARCHIVED' as const:'DEVELOPMENT_ADVANCED' as const};
    const gradeValue=activeLine?line.grade_value:undrawn?.grade??line?.grade_value;
    if(gradeValue)record.grade=normalizeGrade({system:line?.grade_system??'UNSPECIFIED',value:gradeValue});
    record.presentation={mediaOrder:[],numberingRevision:0,numberingPending:false,stableCode:line?.stable_code??null,
      photoId:drawing?.photo_id??null,documentId:drawing?.id??undrawn?.drawing_document_id??null};add(record);
  }
  for(const row of rd('parkings')){
    const record={...base(row.id,'PARKING',row.name),description:row.notes??'',revision:revision(row.aggregate_revision),
      stage:row.tombstoned_at?'ARCHIVED' as const:'DEVELOPMENT_ADVANCED' as const};
    record.spatial.point=point(row.location);record.sectorIds=rd('parkingLinks').filter(l=>l.parking_id===row.id).map(l=>l.place_id);add(record);
  }
  for(const row of rd('approaches')){
    const a=row.payload as Data,origin={origin:'rockdev' as const,id:'approaches:'+row.id};
    for(const segment of a.segments as Data[]){
      const pathSections=z.array(ApproachSectionSchema).parse(segment.sections);
      const coordinates=joinApproachCoordinates(pathSections.map(section=>section.coordinates));
      const record={...base(segment.segmentId,'PATH_SEGMENT',a.name||unnamedApproachName('PATH_SEGMENT')),revision:revision(segment.revision),
        stage:row.retired_at?'ARCHIVED' as const:'DEVELOPMENT_ADVANCED' as const,line:{type:'LineString' as const,coordinates},pathSections};
      if(entries.has(record.id)){if(canonicalValue(fields(entries.get(record.id)!.state.record))!==canonicalValue(fields(record)))throw Error('Conflicting shared segment');}
      else add(record,[origin]);
    }
    for(const path of a.paths as Data[]){
      const active=(a.owners as Data[]).filter(o=>o.pathId===path.pathId&&!o.retiredAt);
      const all=(a.owners as Data[]).filter(o=>o.pathId===path.pathId);
      if(active.length>1)throw Error('A complete legacy path has several owners; an explicit split is required');
      const owner=active[0]??all[0];if(!owner)throw Error('A legacy path has no owning sector');
      // A complete approach lives beside its owning sector, under the sector's area or region.
      const record={...base(path.pathId,'APPROACH',a.name||unnamedApproachName('APPROACH')),parentId:accessParentId(owner.sectorId,id=>entries.get(id)?.state.record),sectorId:owner.sectorId,
        parkingId:a.parkingId??null,segmentIds:path.segmentIds,description:path.notes??'',
        approachPreference:{preferred:owner.preferred??false,tier:owner.preferenceTier??null,revision:revision(owner.preferenceRevision)},
        revision:revision(path.geometryRevision,path.notesRevision,path.characteristicsRevision,a.membershipRevision,a.identityRevision),
        stage:row.retired_at||path.retiredAt||!active.length?'ARCHIVED' as const:'DEVELOPMENT_ADVANCED' as const};
      record.characteristics=(path.characteristics as Data[]).filter(c=>c.status==='ACTIVE'&&c.geometryRevision===path.geometryRevision)
        .map(c=>CharacteristicMutationValueSchema.parse({key:c.key,valueSchemaVersion:c.valueSchemaVersion,value:c.value}));
      const entry=add(record,[origin]);if(a.paths.length===1)entry.aliases.push(a.approachId);
      owners.set('rockdev:approaches:'+row.id,record.id);
    }
  }
  // Keep unlocated and withdrawn subjects as evidence-bearing identities. A
  // historical coordinate never becomes a current location during migration.
  for(const [key,id] of sourceIds){
    if(entries.has(id)||nativeIds.has(id))continue;
    const sourceFacts=current.get(key)??[],resolved=sourceSubjectPlace(sourceFacts.map(f=>({sequence:Number(f.sequence),subjectKind:f.subject_kind,
      field:f.field,value:f.fact.value,operation:f.operation})));
    const last=sourceFacts.at(-1)??facts.find(f=>sourceKey(f.source_id,f.source_subject_id)===key);
    const kind=({crag:'SECTOR',wall:'SECTOR'} as Record<string,string>)[resolved.subjectKind??last?.subject_kind]??String(resolved.subjectKind??last?.subject_kind??'place').toUpperCase();
    const place=db('places').find(p=>sourceIds.get(p.id)===id);
    const record=base(id,ClimbingRecordSchema.innerType().shape.kind.parse(kind),place?.name??resolved.name);
    record.parentId=place?.parent_id?sourceIds.get(place.parent_id)??null:resolved.parentId?sourceIds.get(sourceKey(key.split(':')[0]!,resolved.parentId))??null:null;
    record.stage=place?'DEVELOPMENT_ADVANCED':'ARCHIVED';record.visibility='PUBLIC';record.generated=Boolean(place?.auto);
    record.spatial.point=point(place?.position??resolved.position);record.spatial.footprint=polygon(place?.footprint??resolved.footprint);add(record);
  }
  const published=new Set(db('nodes').map(n=>n.id));
  for(const [key,id] of sourceIds){
    const entry=entries.get(id);if(!entry)throw Error('A source binding targets a missing native record');
    entry.aliases.push(key,'climbing_ingest:'+key);
    const group=current.get(key);if(!group)continue;
    const active=group.filter(f=>f.operation==='upsert'),source=key.split(':')[0]!,subject=key.slice(source.length+1);
    const resolved=sourceSubjectPlace(group.map(f=>({sequence:Number(f.sequence),subjectKind:f.subject_kind,field:f.field,value:f.fact.value,operation:f.operation})));
    // Native media, topo metadata and editor characteristics are never source
    // claims. Preserve them as independent corrections, not copied imports.
    const sourceFields=fields(base(id,entry.state.record.kind,resolved.name));
    sourceFields.name=resolved.name;sourceFields.sources=[{sourceId:source,subjectId:subject}];
    sourceFields.spatial={point:resolved.position,footprint:polygon(resolved.footprint),horizontalUncertaintyMetres:resolved.positionUncertaintyMetres,
      precision:resolved.position?resolved.positionUncertaintyMetres!==null&&resolved.positionUncertaintyMetres<=10?'PRECISE':'APPROXIMATE':'UNKNOWN',
      evidenceIds:active.filter(f=>f.field==='spatial_observation').map(f=>f.revision_id)};
    if(resolved.parentId){const parent=sourceIds.get(sourceKey(source,resolved.parentId));if(!parent)throw Error('A source parent is not covered');
      // The old owner may have explicitly collapsed a source container into
      // this identity. Its original relation stays in the retained fact; it
      // cannot become a self-parent in the canonical contribution.
      sourceFields.parentId=parent===id?null:parent;}
    const sourcePlace=db('places').find(p=>sourceIds.get(p.id)===id);
    if(!resolved.parentId&&sourcePlace?.parent_id)sourceFields.parentId=sourceIds.get(sourcePlace.parent_id)??null;
    sourceFields.generated=Boolean(sourcePlace?.auto);
    // The owner tree identifies established places. A bare map marker can have
    // approved evidence but no place/name; keep it without creating a climb.
    const establishedSubject=sourcePlace||nativeIds.has(id);
    sourceFields.stage=active.length?(establishedSubject?'DEVELOPMENT_ADVANCED':'DEVELOPMENT_STARTED'):'ARCHIVED';
    sourceFields.visibility='PUBLIC';
    sourceFields.description=resolved.description;
    sourceFields.grade=sourceFields.kind==='PROBLEM'&&resolved.grade?{system:'UNSPECIFIED',value:resolved.grade}:null;
    sourceFields.establishment=active.filter(f=>f.field==='spatial_observation').map(f=>{
      const fact=ReviewedFactRevisionV1Schema.parse(f.fact),spatial=SourceSpatialObservationV1Schema.parse(fact.value),geometry=spatial.normalized?.geometry;
      return {id:fact.revisionId,origin:fact.derivation.origin==='SCANNER'?'SCANNER' as const:fact.derivation.origin==='FIELD'?'FIELD' as const:'SOURCE' as const,
        independent:['subject_position','area_reference','boundary'].includes(spatial.role)&&fact.derivation.origin!=='SCANNER'&&!fact.derivation.scannerDerived,
        scannerDerived:fact.derivation.scannerDerived,uncertain:fact.uncertain,withdrawn:false,presence:'PRESENT' as const,
        position:geometry?.type==='Point'?geometry:null,horizontalUncertaintyMetres:spatial.positionalUncertainty?.horizontalMetres??null,
        containingArea:spatial.extent??(geometry?.type==='Polygon'?geometry:null),confidenceLevel:spatial.positionalUncertainty?.confidenceLevel??null,
        citationId:fact.observationId,revision:new Date(f.received_at).getTime()};
    });
    const contribution:Contribution={key:'climbing_ingest:'+key,revision:revision(...group.map(f=>f.sequence)),withdrawn:!active.length,
      fields:sourceFields,claimIds:group.map(f=>f.revision_id)};
    entry.state.contributions.push(contribution);
    entry.state.record.sources.push(...sourceFields.sources);
    entry.state.record.establishment.push(...sourceFields.establishment);
    if(active.length){entry.state.record.visibility=sourceFields.visibility;
      const native=bindings.find(b=>b.record_id===id&&b.source_id===source&&b.source_subject_id===subject);
      // The owner retained its last imported baseline. Equality means this is
      // still an imported value; a different value is a deliberate local edit.
      // Missing baselines are preserved conservatively, never guessed away.
      if(!nativeIds.has(id)||native?.baseline&&entry.state.record.description===native.baseline.description)
        entry.state.record.description=sourceFields.description;
      if(sourceFields.kind==='PROBLEM'&&(!nativeIds.has(id)||native?.baseline&&
        // Records resolve to Font: compare grades as read, so a lower-case baseline still counts as the imported value.
        canonicalValue(fontValue(entry.state.record.grade?.value))===canonicalValue(fontValue(native.baseline.grade))))
        entry.state.record.grade=normalizeGrade(sourceFields.grade);
      const nativePlace=containers.get(id)??boulders.get(id),publishedNode=db('nodes').find(n=>n.id===id);
      if(sourcePlace&&!publishedNode?.provenance?.humanEdited&&(!nativePlace?.last_human_editor_id||
        canonicalValue(entry.state.record.spatial.point)===canonicalValue(native?.baseline?.location))){
        entry.state.record.spatial.point=point(sourcePlace.position);
        entry.state.record.spatial.footprint=polygon(sourcePlace.footprint);
      }
      // Retained editor coordinates win; uncertainty is adopted only for the
      // exact source position, never transferred to a moved point.
      if(canonicalValue(entry.state.record.spatial.point)===canonicalValue(sourceFields.spatial.point)){
        entry.state.record.spatial.horizontalUncertaintyMetres=sourceFields.spatial.horizontalUncertaintyMetres;
        entry.state.record.spatial.evidenceIds=sourceFields.spatial.evidenceIds;
      }
      if(!nativeIds.has(id)||native?.withdrawn_at==null&&entry.state.record.stage==='DEVELOPMENT_ADVANCED')entry.state.record.stage=sourceFields.stage;
    }
  }
  for(const row of rd('characteristics')){
    const entry=entries.get(row.subject_id);if(!entry||row.status!=='ACTIVE')continue;
    entry.state.record.characteristics.push(CharacteristicMutationValueSchema.parse({key:row.key,valueSchemaVersion:row.value_schema_version,value:row.payload}));
  }
  for(const submission of submissions.values()){
    const entry=entries.get(submission.boulder_id);if(!entry)throw Error('A photo submission has no climbing owner');
    const photo=[...photos.values()].find(p=>p.submission_id===submission.id),blob=photo&&media.get(photo.blob_id);
    const node=db('nodes').find(n=>n.id===submission.boulder_id),publishedMedia=node?.media?.some((m:Data)=>m.id===(photo?.id??submission.id));
    const archived=Boolean(submission.archived_at||photo?.deleted_at||photo&&photo.publication_state!=='ACTIVE');
    const ready=blob&&!blob.purged_at&&Number(blob.byte_size)<=64*1024*1024;
    entry.state.record.media.push({id:photo?.id??submission.id,assetId:photo?.id??submission.id,kind:'PHOTO',provider:'ROCKDEV',revision:1,
      versionId:null,problemIds:[],sha256:ready?blob.sha256:null,byteSize:ready?Number(blob.byte_size):null,mimeType:ready?blob.mime_type:null,
      visibility:publishedMedia?'MEMBERS':'PRIVATE',...(submission.captured_at?{capturedAt:new Date(submission.captured_at).toISOString()}:{}),
      status:archived?'ARCHIVED':ready?'READY':'PENDING',attribution:`Rockdev · ${submission.source_kind}`});
  }
  for(const drawing of drawings.values()){
    const id=boulderForPhoto(drawing.photo_id),entry=id&&entries.get(id);if(!entry)throw Error('A topo has no climbing owner');
    const row=presented.get(drawing.id),rev=row&&drawingRevisions.get(row.revision_id),verification=rev?.verification_result;
    const node=db('nodes').find(n=>n.id===id),presentation=node?.details?.topoPresentations?.[drawing.id];
    const publishedMedia=node?.media?.find((m:Data)=>m.id===drawing.id),archived=Boolean(drawing.archived_at||drawing.state==='ARCHIVED');
    // The retained verifier/presentation is authoritative about visible ink.
    // A PNG checksum alone cannot make an empty drawing a ready topo.
    const ready=publishedMedia?.status==='READY'&&rev?.verified&&publishedMedia.sha256===rev.rendered_png_sha256;
    const reference:ClimbingRecord['media'][number]={id:drawing.id,assetId:drawing.id,kind:'TOPO',provider:'ROCKDEV',revision:revision(rev?.revision_number,drawing.lifecycle_revision),
      visibility:publishedMedia?'MEMBERS':'PRIVATE',
      versionId:ready?rev.id:null,problemIds:[...lines.values()].filter(l=>l.drawing_document_id===drawing.id&&!l.archived_at&&l.state==='ACTIVE').map(l=>l.id),
      sha256:ready?rev.rendered_png_sha256:null,byteSize:ready?Number(rev.rendered_png_byte_size):null,mimeType:ready?'image/png':null,
      status:archived?'ARCHIVED':ready?'READY':'PENDING',attribution:'Rockdev · verified drawing revision'};
    if(presentation)reference.presentation=TopoPresentationSchema.parse(presentation);
    entry.state.record.media.push(reference);
  }
  for(const order of rd('photoOrders')){
    const entry=entries.get(order.boulder_id);if(!entry)throw Error('Photo order has no climbing owner');
    const numbering=rd('numbering').find(n=>n.boulder_id===order.boulder_id),presentation=rd('presentations').find(p=>p.id===numbering?.presentation_id);
    const ids=(presentation?.photo_ids??order.photo_ids) as string[];
    entry.state.record.presentation={mediaOrder:ids.flatMap(id=>[id,...[...drawings.values()].filter(d=>d.photo_id===id&&!d.archived_at).map(d=>d.id)]),
      numberingRevision:Number(presentation?.numbering_revision??0),numberingPending:Number(numbering?.revision??0)!==Number(presentation?.numbering_revision??0),
      stableCode:null,photoId:null,documentId:null};
  }
  const positionEvidence=new Map(rd('positionEvidence').map(position=>[`${position.place_id}:${position.geometry_revision}`,position]));
  const latestStage=new Map<string,Data>();
  for(const decision of rd('stageDecisions')){
    const previous=latestStage.get(decision.place_id);
    if(!previous||new Date(decision.created_at).getTime()>new Date(previous.created_at).getTime()||
      decision.created_at===previous.created_at&&decision.id>previous.id)latestStage.set(decision.place_id,decision);
  }
  for(const decision of rd('stageDecisions')){
    const entry=entries.get(decision.place_id);if(!entry)throw Error('Development evidence has no climbing identity');
    const native=boulders.get(decision.place_id),measurement=native&&positionEvidence.get(`${native.id}:${native.geometry_revision}`);
    const latest=latestStage.get(decision.place_id)===decision&&decision.lifecycle===entry.state.record.stage;
    const retained=latest&&measurement&&canonicalValue(measurement.location)===canonicalValue(entry.state.record.spatial.point)?measurement:undefined;
    const parent=native&&containers.get(native.parent_place_id);
    // Only the latest still-current development decision can use its current
    // measured position or explicitly curated containing area. Historical
    // decisions retain unknown accuracy; moving a point cannot inherit it.
    if(retained){entry.state.record.spatial.horizontalUncertaintyMetres=retained.horizontal_uncertainty_metres;
      entry.state.record.spatial.evidenceIds.push(`position:${retained.place_id}:${retained.geometry_revision}`);}
    const containingArea=latest&&parent?.footprint_mode==='CURATED'&&!parent.tombstoned_at?polygon(parent.footprint):null;
    entry.state.record.establishment.push({id:decision.id,origin:'DEVELOPMENT',independent:true,scannerDerived:false,uncertain:decision.presence==='UNCERTAIN',
      withdrawn:false,presence:decision.presence==='UNCERTAIN'?'UNKNOWN':decision.presence,position:retained?point(retained.location):null,
      horizontalUncertaintyMetres:retained?.horizontal_uncertainty_metres??null,containingArea,
      citationId:decision.mutation_id+(retained?`:position:${retained.mutation_id}`:'')+(containingArea?`:sector:${parent!.id}:geometry:${parent!.geometry_revision}`:''),
      revision:Math.max(Math.floor(new Date(decision.created_at).getTime()),retained?Math.floor(new Date(retained.created_at).getTime()):0)});
  }
  // A projection's ancestors are published context, as in the existing viewer.
  const pending=[...published],visited=new Set<string>();
  while(pending.length){const id=pending.pop()!;if(visited.has(id))continue;visited.add(id);
    const entry=entries.get(id);if(!entry)throw Error('Published identity not covered by the exports');
    entry.state.record.visibility='PUBLIC';
    for(const target of [entry.state.record.parentId,entry.state.record.parkingId,...entry.state.record.segmentIds])if(target)pending.push(target);
  }
  // Use the runtime source resolver for imported claim baselines too. Generated
  // display outlines and parents are source results, not human overrides that
  // would freeze the old tree on its first subsequent delivery.
  const sourceHeads:SourceHead[]=[...current.values()].flat().map(row=>({sourceSystem:row.source_system??'CLIMBING_INGEST',
    sourceId:row.source_id,sequence:Number(row.sequence),receivedAt:new Date(row.received_at).toISOString(),
    fact:{...row.fact,sourceSubjectId:row.source_subject_id,subjectKind:row.subject_kind,field:row.field,
      operation:row.operation,visibility:row.visibility,revisionId:row.revision_id}}));
  const sourceAliases=new Map<string,string>();
  for(const [key,id] of sourceIds){sourceAliases.set(key,id);sourceAliases.set('climbing_ingest:'+key,id);}
  for(const entry of entries.values())for(const alias of [entry.state.record.id,...entry.aliases])sourceAliases.set(alias,entry.state.record.id);
  // Native parent links are independently retained editor structure. Make them
  // visible to child-first planning before the final correction diff is computed.
  const projectionStates=new Map([...entries].map(([id,entry])=>[id,nativeIds.has(id)&&entry.state.record.parentId?
    {...entry.state,corrections:{...entry.state.corrections,parentId:entry.state.record.parentId}}:entry.state]));
  for(const planned of planSourceProjection(sourceHeads,projectionStates,sourceAliases)){
    let entry=entries.get(planned.id);
    if(!entry){
      // Final approved heads may be ahead of the old viewer's asynchronous
      // tree. Recompute their organizational context from the complete retained
      // export instead of requiring that stale projection to have caught up.
      if(planned.contribution.withdrawn)throw Error('A withdrawn source identity is absent from the owner export');
      const references=planned.contribution.fields.sources.flatMap(source=>planned.contribution.claimIds.flatMap(claim=>{
        const fact=factByRevision.get(sourceKey(source.sourceId,claim));
        return fact?[{origin:'rockdb' as const,id:originalId('facts',fact)}]:[];
      }));
      if(planned.contribution.claimIds.length&&!references.length)throw Error('New source context has no retained claim');
      entry={state:newSourceRecord(planned.id,planned.contribution),aliases:[],originals:[],
        derivedFrom:references.length?references:[{origin:'rockdb',id:'header'}]};
      entries.set(planned.id,entry);
    }
    entry.state.contributions=entry.state.contributions.filter(c=>c.key!==planned.contribution.key).concat(planned.contribution);
    entry.aliases.push(...planned.aliases);
  }
  for(const entry of entries.values()){
    const record=entry.state.record;
    if(nativeIds.has(record.id)||rd('parkings').some(p=>p.id===record.id)||record.kind==='APPROACH')entry.aliases.push(`rockdev:${rockdev.header.producerId}:${record.id}`);
    record.spatial.precision=record.spatial.point?record.spatial.horizontalUncertaintyMetres!==null&&record.spatial.horizontalUncertaintyMetres<=10?'PRECISE':'APPROXIMATE':'UNKNOWN';
    record.sources=record.sources.filter((s,i,a)=>a.findIndex(x=>x.sourceId===s.sourceId&&x.subjectId===s.subjectId)===i);
    record.establishment=record.establishment.filter((e,i,a)=>a.findIndex(x=>x.id===e.id)===i);
    const active=entry.state.contributions.filter(c=>!c.withdrawn).sort((a,b)=>a.key.localeCompare(b.key));
    entry.state.createdByHuman=!entry.state.contributions.length;
    const resolved=active[0]?.fields;
    const corrections:Record<string,unknown>={};
    for(const [key,value] of Object.entries(fields(record))){
      // A grade that only reads as Font of what the source printed is the source's grade, not an editor's correction.
      const same=key==='grade'&&resolved?canonicalValue(normalizeGrade(value as RecordFields['grade']))===canonicalValue(normalizeGrade(resolved.grade)):
        resolved&&canonicalValue(value)===canonicalValue(resolved[key as keyof RecordFields]);
      if(!same)corrections[key]=value;
    }
    // Combined claim arrays are reducer results, not editor overrides.
    if(active.length){delete corrections.sources;
      const development=record.establishment.filter(e=>e.origin==='DEVELOPMENT');
      if(development.length)corrections.establishment=development;else delete corrections.establishment;}
    // A source-only subject withdrawn before migration has no independent
    // editor state. Its archived defaults are not human overrides; a future
    // approved revision must be able to establish that same identity again.
    if(entry.state.contributions.length&&!nativeIds.has(record.id))
      for(const key of Object.keys(corrections))delete corrections[key];
    const derivations:RecordState['corrections']={};
    if(record.grouping){derivations.grouping=record.grouping;delete corrections.grouping;
      if(record.grouping.membership==='AUTOMATIC'){
        derivations.parentId=record.parentId;delete corrections.parentId;
        const native=containers.get(record.id);
        if(native&&native.source_kind!=='CATALOG'&&native.footprint_mode==='AUTOMATIC'){
          derivations.spatial=record.spatial;delete corrections.spatial;
        }
      }
    }
    const generatedByOwner=record.generated&&containers.has(record.id)&&!entry.state.contributions.length;
    const state={...entry.state,record,corrections,...(Object.keys(derivations).length?{derivations}:{}),
      ...(generatedByOwner?{generatedByOwner:true,createdByHuman:false}:{})};
    entry.state=RecordStateSchema.parse({...state,record:{...resolveRecordState(state),revision:record.revision}});
    entry.aliases=[...new Set(entry.aliases)];
  }
  for(const [oldId,target] of redirects){const id=redirected(target),entry=entries.get(id);if(!entry)throw Error('A legacy redirect has no target');
    if(entries.get(oldId)?.state.record.stage!=='ARCHIVED')throw Error('A legacy redirect would hide an active identity');
    entries.get(oldId)!.aliases=entries.get(oldId)!.aliases.filter(alias=>alias!==oldId&&alias!==`rockdev:${rockdev.header.producerId}:${oldId}`);
    entry.aliases.push(oldId,`rockdev:${rockdev.header.producerId}:${oldId}`);
    for(const other of entries.values())other.state=replaceRecordReferences(other.state,oldId,id);
  }
  const supportingOriginals:Original[]=[],origins:ClimbingSnapshot['origins']=[];
  const sourceOwner=(data:Data)=>sourceIds.get(sourceKey(data.source_id,data.source_subject_id));
  function owner(application:Export['application'],type:string,data:Data):string|undefined{
    if(application==='rockdb'){
      if(type==='facts')return sourceOwner(data);
      if(type==='heads'){const fact=factByRevision.get(sourceKey(data.source_id,data.revision_id));return fact&&sourceOwner(fact);}
      if(type==='places')return sourceIds.get(data.id);
      if(type==='nodes')return entries.has(data.id)?data.id:undefined;
      if(['header','labels','projection'].includes(type))return undefined;
    }else{
      if(['containers','boulders','problems','topoLines','parkings','landmarks'].includes(type))return data.id;
      if(type==='approaches')return owners.get('rockdev:approaches:'+data.id);
      if(['bindings','areaAliases'].includes(type))return data.record_id;
      if(['stageDecisions','positionEvidence','readiness'].includes(type))return data.place_id;
      if(type==='characteristics')return entries.has(data.subject_id)?data.subject_id:undefined;
      if(type==='parkingLinks')return data.parking_id;
      if(['photoSubmissions','presentations','numbering','photoOrders'].includes(type))return data.boulder_id;
      if(type==='photos')return boulderForPhoto(data.id);
      if(type==='drawings')return boulderForPhoto(data.photo_id);
      if(['presentedRevisions','drawingRevisions'].includes(type)){const drawing=drawings.get(data.drawing_document_id);return drawing&&boulderForPhoto(drawing.photo_id);}
      if(type==='problemNumbers')return entries.has(data.problem_id)?data.problem_id:undefined;
      if(['header','media','groupingPolicies'].includes(type))return undefined;
    }
    throw Error('Unsupported legacy export section: '+application+'/'+type);
  }
  for(const exported of [rockdev,rockdb]){
    const originals:Original[]=[],seen=new Set<string>();
    for(const row of [{type:'header',data:exported.header},...exported.rows]){
      const id=originalId(row.type,row.data);if(seen.has(id))throw Error('Duplicate legacy export row');seen.add(id);
      const payload={type:row.type,data:row.data},original:Original={origin:exported.application,id,
        revision:String(row.data.revision??row.data.aggregate_revision??row.data.sequence??row.data.updated_at??exported.header.watermark),payload,sha256:hash(payload)};
      originals.push(original);const target=owner(exported.application,row.type,row.data);
      if(target){const entry=entries.get(target);if(!entry)throw Error('An original targets a missing climbing identity');entry.originals.push(original);}
      else supportingOriginals.push(original);
    }
    originals.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    origins.push({application:exported.application,watermark:exported.header.watermark,recordCount:originals.length,exportSha256:hash(originals)});
  }
  const hierarchy=completePhysicalHierarchy(new Map([...entries].map(([id,entry])=>[id,entry.state])),
    (kind,parts)=>uuid('climbing-hierarchy:'+kind+':'+parts.join(':')),true);
  for(const [id,state] of hierarchy)if(entries.has(id))entries.get(id)!.state=state;
  for(const [id,state] of hierarchy){
    if(entries.has(id))continue;
    // Every generated organizational container is traceable to retained input.
    const child=[...entries.values()].find(entry=>entry.state.record.parentId===id);
    const original=child?.originals[0];
    const derivedFrom=original?[{origin:original.origin,id:original.id}]:child?.derivedFrom??[];
    if(!derivedFrom.length)throw Error('Required hierarchy has no retained origin');
    entries.set(id,{state,aliases:[],originals:[],derivedFrom});
  }
  const snapshot:ClimbingSnapshot={snapshotId,capturedAt:new Date(Math.max(new Date(rockdev.header.capturedAt).getTime(),new Date(rockdb.header.capturedAt).getTime())).toISOString(),
    origins,entries:[...entries.values()].sort((a,b)=>a.state.record.id.localeCompare(b.state.record.id)),supportingOriginals};
  const policy=rd('groupingPolicies').sort((a,b)=>Number(a.revision)-Number(b.revision)).at(-1);
  if(policy)snapshot.groupingPolicy=GroupingPolicySchema.parse({schemaVersion:1,revision:Number(policy.revision),
    distances:{sectorMetres:policy.sector_metres,areaMetres:policy.area_metres,regionMetres:policy.region_metres},
    updatedAt:policy.updated_at,updatedBy:policy.actor_user_id??null});
  return planBackfill(snapshot);
}
