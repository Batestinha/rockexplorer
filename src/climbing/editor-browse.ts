import {PendingGuideMapsSchema} from './ingestion-preparation.js';
import {z} from 'zod';
import {facilitySearchText,FacilityDetailsSchema} from './facility.js';
import {isClimb,isRopedClimb} from './roped-model.js';
import {frenchRouteRank} from './route-grades.js';
import {gradeRank} from './grade-normalize.js';
import {ClimbProcessingSchema} from './climb-details.js';
import {ClimbingExplorerIndex,shownGrade} from './explorer.js';
import {climbingRecordName,RecordIdSchema,type ClimbingRecord} from './model.js';
import {CharacteristicReadValueSchema,type CharacteristicReadValue} from './characteristics.js';
import {ADDITIONAL_CHARACTERISTIC_SCHEMAS} from './characteristic-details.js';
import {DisplayNameVerificationSchema,VerificationSchema} from './unverified.js';
import {CharacteristicFilterQueryParameterV2Schema,matchesCharacteristicPath,type CharacteristicFilterValue} from './characteristic-filters.js';

/** Presentation of the shared records in the existing editor inventory. Photo
 * branches are media references, never a second climbing hierarchy. Discovery
 * candidates remain in their specialist service until a person creates a place. */
const NodeId=z.string().min(1).max(1040).regex(/^(?:place|photo|problem|candidate|landmark):[^\s\x00-\x1f\x7f]+$|^branch:(?:ungrouped|candidates)$/u);
export const ClimbingEditorBrowseKindSchema=z.enum(['REGION','AREA','SECTOR','BOULDER','SEARCH_AREA','PHOTO','PROBLEM','CLIFF','ROUTE','PITCH','CLIMBING_FACILITY','CANDIDATE','LANDMARK','BRANCH']);
const Kinds=ClimbingEditorBrowseKindSchema;
export const ClimbingEditorBrowsePathPartSchema=z.object({nodeId:NodeId,name:z.string(),kind:Kinds,
  verification:DisplayNameVerificationSchema.optional(),guideMaps:PendingGuideMapsSchema.optional()}).strict();
const PathPart=ClimbingEditorBrowsePathPartSchema;
export const ClimbingEditorBrowseQuerySchema=z.object({
  mode:z.enum(['TREE','FLAT']).default('TREE'),records:z.enum(['ALL','PLACES','CANDIDATES']).optional(),
  landmarks:z.literal('INCLUDE').optional(),parentNodeId:NodeId.optional(),q:z.string().trim().max(240).default(''),
  placesOnly:z.union([z.literal(true),z.literal('true').transform(()=>true as const)]).optional(),
  kind:z.enum(['REGION','AREA','SECTOR','BOULDER','SEARCH_AREA','PLACE','CLIFF_TO_APRON','PHOTO','PROBLEM','CLIFF','ROUTE','PITCH','CLIMBING_FACILITY','CANDIDATE']).optional(),
  stage:z.string().trim().min(1).max(80).optional(),
  includeBusted:z.union([z.boolean(),z.enum(['true','false']).transform(v=>v==='true')]).optional(),
  archive:z.enum(['ACTIVE','ARCHIVED','ALL']).default('ACTIVE'),
  pendingReview:z.union([z.boolean(),z.enum(['true','false']).transform(v=>v==='true')]).optional(),
  sort:z.enum(['PATH_ASC','LAST_EDIT_DESC','GRADE_ASC']).default('PATH_ASC'),
  characteristicFilters:CharacteristicFilterQueryParameterV2Schema,
  cursor:z.string().min(1).max(512).optional(),limit:z.coerce.number().int().min(1).max(100).default(50),
}).strict();
export type ClimbingEditorBrowseQuery=z.infer<typeof ClimbingEditorBrowseQuerySchema>;
// sourceSubject is a permanent owner ID. Historical native DTOs used UUIDs,
// but source aliases and canonical IDs must never be rewritten to fit a widget.
const sourceIdentity=<S extends z.ZodRawShape>(option:z.ZodObject<S>)=>option.extend({sourceSubject:z.object({
  kind:z.enum(['PLACE','PROBLEM','APPROACH_ROUTE']),subjectId:RecordIdSchema}).strict()});
export const ClimbingCharacteristicReadSchema:z.ZodType<CharacteristicReadValue>=z.union([sourceIdentity(CharacteristicReadValueSchema.options[0]),sourceIdentity(CharacteristicReadValueSchema.options[1]),
  sourceIdentity(CharacteristicReadValueSchema.options[2]),sourceIdentity(CharacteristicReadValueSchema.options[3]),
  sourceIdentity(CharacteristicReadValueSchema.options[4]),sourceIdentity(CharacteristicReadValueSchema.options[5]),
  sourceIdentity(CharacteristicReadValueSchema.options[6]),sourceIdentity(CharacteristicReadValueSchema.options[7]),
  sourceIdentity(CharacteristicReadValueSchema.options[8]),sourceIdentity(CharacteristicReadValueSchema.options[9]),
  ...ADDITIONAL_CHARACTERISTIC_SCHEMAS.map(schema=>schema.extend({resolution:z.literal('DIRECT'),
    sourceSubject:z.object({kind:z.enum(['PLACE','PROBLEM','APPROACH_ROUTE']),subjectId:RecordIdSchema}).strict(),
    observedAt:z.string().datetime({offset:true}).optional()}))]);
export const ClimbingEditorBrowseNodeSchema=z.object({
  nodeId:NodeId,parentNodeId:NodeId.nullable(),kind:Kinds,name:z.string(),path:z.array(PathPart).max(38),
  placeId:RecordIdSchema.nullable(),candidateId:RecordIdSchema.nullable(),photoId:RecordIdSchema.nullable(),
  problemId:RecordIdSchema.nullable(),mapPlaceId:RecordIdSchema.nullable(),stage:z.string(),archiveState:z.enum(['ACTIVE','ARCHIVED']),
  lastEditedAt:z.string().datetime({offset:true}),grade:z.string().nullable(),description:z.string().nullable(),
  facility:FacilityDetailsSchema.optional(),characteristics:z.array(ClimbingCharacteristicReadSchema).max(32),matched:z.boolean(),hasChildren:z.boolean(),
  /** The record's unverified readings (2.6.1): the list tags a marked name or grade. Absent when none. */
  verification:VerificationSchema.optional(),guideMaps:PendingGuideMapsSchema.optional(),
  /** The record is waiting for a person in Rockdev. Absent when it is accepted. */
  pendingReview:z.literal(true).optional(),
  /** Public and awaiting review of the individual marked facts. */
  review:z.literal('MARKED_PENDING').optional(),
  processing:z.array(ClimbProcessingSchema).max(512).optional(),
}).strict().superRefine((node,ctx)=>{
  if(node.path.at(-1)?.nodeId!==node.nodeId||(node.path.at(-2)?.nodeId??null)!==node.parentNodeId)
    ctx.addIssue({code:'custom',message:'The path must end with this node and its parent'});
});
export type ClimbingEditorBrowseNode=z.infer<typeof ClimbingEditorBrowseNodeSchema>;
export const ClimbingEditorBrowsePageSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.editor-browse.v1'),
  mode:z.enum(['TREE','FLAT']),nodes:z.array(ClimbingEditorBrowseNodeSchema).max(100),nextCursor:z.string().max(512).nullable(),
  startCursor:z.string().max(512),continuations:z.array(z.string().max(512)).max(100),revision:z.string(),filterCatalogVersion:z.literal(1)}).strict()
  .refine(page=>page.nodes.length===page.continuations.length,'Every row has its exact continuation');
export class EditorBrowseCursorError extends Error{}
type Node=ClimbingEditorBrowseNode;
type Entry={node:Node;record:ClimbingRecord;lineage:ClimbingRecord[];featureKind:string};
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0;
const normalized=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const kind=(record:ClimbingRecord):Node['kind']=>record.kind==='PLACE'?'LANDMARK':
  record.kind as Node['kind'];
const identity=(record:ClimbingRecord)=>(isClimb(record.kind)?'problem:':record.kind==='PLACE'?'landmark:':'place:')+record.id;
const pathOrder=(node:Node)=>node.path.map(p=>(p.kind==='BRANCH'?'~ ':'')+p.name);
export function compareEditorBrowseNodes(a:Node,b:Node,sort:ClimbingEditorBrowseQuery['sort']){
  if(sort==='LAST_EDIT_DESC')return cmp(b.lastEditedAt,a.lastEditedAt)||cmp(a.nodeId,b.nodeId);
  if(sort==='GRADE_ASC'&&a.grade!==b.grade){
    const rank=(n:Node)=>n.grade===null?Infinity:(isRopedClimb(n.kind)?frenchRouteRank(n.grade.replace(/^French /u,'')):gradeRank(n.grade))??Infinity;
    return rank(a)-rank(b)||cmp(a.grade??'\uffff',b.grade??'\uffff');
  }
  const x=pathOrder(a),y=pathOrder(b);
  for(let i=0;i<Math.min(x.length,y.length);i++){const result=cmp(x[i]!,y[i]!);if(result)return result;}
  return x.length-y.length||cmp(a.nodeId,b.nodeId);
}

export class ClimbingEditorBrowseIndex{
  private readonly entries=new Map<string,Entry>();
  private readonly approaches=new Map<string,{values:CharacteristicFilterValue[];lineage:ClimbingRecord[]}[]>();
  constructor(private readonly index:ClimbingExplorerIndex){
    for(const record of index.records.values()){
      if(record.kind==='PATH_SEGMENT'||record.kind==='PARKING'||record.kind==='APPROACH')continue;
      const item=index.item(record.id)!,lineage=item.path.map(p=>index.records.get(p.id)!);
      const path:Node['path']=item.path.map(({id,name,verification,guideMaps})=>{
        const r=index.records.get(id)!;
        return {nodeId:identity(r),name,kind:kind(r),...(verification?{verification}:{}),...(guideMaps?{guideMaps}:{})};
      });
      if(lineage[0]?.kind!=='REGION')path.unshift({nodeId:'branch:ungrouped',name:'Ungrouped',kind:'BRANCH'});
      const mapRecord=isClimb(record.kind)?(record.climb?.rockId?index.records.get(record.climb.rockId):undefined)??lineage.slice(0,-1).filter(r=>!isClimb(r.kind)).at(-1):record;
      const node:Node={nodeId:identity(record),parentNodeId:path.at(-2)?.nodeId??null,kind:kind(record),name:climbingRecordName(record),path,
        placeId:mapRecord?.id??null,candidateId:null,photoId:null,problemId:isClimb(record.kind)?record.id:null,
        mapPlaceId:mapRecord?.id??null,stage:record.stage,archiveState:lineage.some(r=>r.stage==='ARCHIVED')?'ARCHIVED':'ACTIVE',
        lastEditedAt:item.updatedAt,grade:record.grade?shownGrade(record.grade):null,
        description:record.description||null,...(record.facility?{facility:record.facility}:{}),characteristics:record.characteristics.map(value=>({...value,resolution:'DIRECT',
          sourceSubject:{kind:isClimb(record.kind)?'PROBLEM':'PLACE',subjectId:record.id}})),matched:true,hasChildren:false,
        ...(record.verification?{verification:record.verification}:{}),
        ...(record.kind==='SECTOR'&&record.container?.guideMaps.status==='PENDING'?{guideMaps:record.container.guideMaps}:{}),
        ...(record.review==='PENDING'||record.review==='MARKED_PENDING'?{pendingReview:true as const}:{}),
        ...(record.review==='MARKED_PENDING'?{review:record.review}:{}),
        ...(record.climb?.processing?.some(p=>p.source||p.sourceAssessment)?{processing:record.climb.processing}:{})};
      this.entries.set(node.nodeId,{node,record,lineage,featureKind:record.kind});
    }
    const photoOwners=new Map<string,number>();
    for(const record of index.records.values())for(const media of record.media)if(media.kind==='PHOTO'&&media.status!=='ARCHIVED')
      photoOwners.set(media.assetId,(photoOwners.get(media.assetId)??0)+1);
    for(const record of index.records.values()){
      if(record.kind==='APPROACH'&&record.sectorId){
        // An approach lives beside its sector; its lineage for filtering is the sector it serves.
        const item=index.item(record.id)!,values=item.details.characteristics as CharacteristicFilterValue[];
        const sector=index.item(record.sectorId),all=this.approaches.get(record.sectorId)??[];
        all.push({values,lineage:[...(sector?.path??[]).map(p=>index.records.get(p.id)!),record]});this.approaches.set(record.sectorId,all);
      }
      const parent=this.entries.get(identity(record));if(!parent)continue;
      for(const media of record.media){
        if(media.kind!=='PHOTO'||media.status==='ARCHIVED')continue;
        const name=media.capturedAt?'Photo '+media.capturedAt.slice(0,10):'Photo',
          id='photo:'+(photoOwners.get(media.assetId)!>1?record.id+':':'')+media.assetId;
        const path=[...parent.node.path,{nodeId:id,name,kind:'PHOTO' as const}];
        if(this.entries.has(id))throw Error('Duplicate photo reference');
        if(this.entries.size>=100000)throw Error('Editor inventory exceeds its bound');
        // A photo row shows no name or grade of its own, so it carries no unverified marks.
        const {verification:_marks,pendingReview:_pending,review:_review,processing:_processing,...base}=parent.node;
        const node:Node={...base,nodeId:id,parentNodeId:parent.node.nodeId,kind:'PHOTO',name,path,
          photoId:media.assetId,problemId:null,characteristics:[],description:null,grade:null,
          lastEditedAt:media.capturedAt??parent.node.lastEditedAt,hasChildren:false};
        this.entries.set(id,{...parent,node,featureKind:'PHOTO'});
      }
    }
    for(const entry of this.entries.values()){
      const photoId=isClimb(entry.record.kind)?entry.record.presentation?.photoId:null;
      const photo=photoId?this.entries.get('photo:'+(photoOwners.get(photoId)!>1?entry.record.parentId+':':'')+photoId):undefined;
      if(photo&&photo.record.id===entry.record.parentId){
        entry.node.photoId=photoId!;entry.node.parentNodeId=photo.node.nodeId;
        entry.node.path=[...photo.node.path,entry.node.path.at(-1)!];
      }
      if(entry.node.parentNodeId){const parent=this.entries.get(entry.node.parentNodeId);if(parent)parent.node.hasChildren=true;}
    }
  }
  nodes(raw:unknown){
    const q=ClimbingEditorBrowseQuerySchema.parse(raw),busted=q.includeBusted===true||q.stage==='BUSTED';
    if(q.records==='CANDIDATES')return [];
    let parent=q.parentNodeId;
    if(parent&&!this.entries.has(parent)&&!parent.startsWith('branch:')){
      const id=this.index.resolve(parent.slice(parent.indexOf(':')+1)),record=id?this.index.records.get(id):undefined;
      if(record)parent=identity(record);
    }
    const eligible=(lineage:ClimbingRecord[])=>
      (busted||!lineage.some(r=>r.stage==='BUSTED'))&&(q.archive!=='ACTIVE'||!lineage.some(r=>r.stage==='ARCHIVED'));
    const pendingAncestors=q.pendingReview?new Set<string>():undefined;
    if(pendingAncestors)for(const {node,record} of this.entries.values())
      if(record.review==='PENDING'||record.review==='MARKED_PENDING')for(const part of node.path)pendingAncestors.add(part.nodeId);
    const matching=new Set<string>();
    if(q.characteristicFilters.length)for(const {node,record,lineage} of this.entries.values()){
      if(!eligible(lineage))continue;
      const approaches=lineage.filter(r=>r.kind==='SECTOR').flatMap(r=>this.approaches.get(r.id)??[])
        .filter(a=>eligible(a.lineage)).map(a=>a.values);
      if(matchesCharacteristicPath({places:lineage.filter(r=>!isClimb(r.kind)).map(r=>r.characteristics),
        problems:isClimb(record.kind)?[record.characteristics]:[],approaches},q.characteristicFilters))
        for(const part of node.path)matching.add(part.nodeId);
    }
    return [...this.entries.values()].filter(({node,record,lineage,featureKind})=>{
      if(q.placesOnly&&(node.kind==='PHOTO'||isClimb(node.kind)))return false;
      if(node.kind==='LANDMARK'&&q.landmarks!=='INCLUDE')return false;
      if(parent&&node.parentNodeId!==parent)return false;
      if(q.kind&&q.kind!==node.kind&&q.kind!==featureKind)return false;
      if(q.stage&&q.stage!==node.stage&&!(q.stage==='ARCHIVED'&&node.archiveState==='ARCHIVED'))return false;
      if(!busted&&lineage.some(r=>r.stage==='BUSTED'))return false;
      if(q.archive!=='ALL'&&node.archiveState!==q.archive)return false;
      if(pendingAncestors&&!pendingAncestors.has(node.nodeId))return false;
      if(q.q&&!normalized([node.name,node.description,node.grade,record.climb?.locationHint?.description,facilitySearchText(record.facility),record.presentation?.stableCode,
        ...record.characteristics.map(value=>value.key.replaceAll('_',' '))].filter(Boolean).join(' ')).includes(normalized(q.q)))return false;
      if(q.characteristicFilters.length&&!matching.has(node.nodeId))return false;
      return true;
    }).map(entry=>entry.node).sort((a,b)=>compareEditorBrowseNodes(a,b,q.sort));
  }
  page(raw:unknown,scopeHash:(value:unknown)=>string){
    const q=ClimbingEditorBrowseQuerySchema.parse(raw),{cursor,...scope}=q,hash=scopeHash(scope);
    let offset=0;
    if(cursor){try{const saved=z.object({epoch:z.string(),scope:z.string(),offset:z.number().int().nonnegative().max(100000)}).strict()
      .parse(JSON.parse(decodeURIComponent(cursor)));
      if(saved.epoch!==this.index.revision||saved.scope!==hash)throw Error();offset=saved.offset;
    }catch{throw new EditorBrowseCursorError('Browse changed; refresh the list');}}
    const nodes=this.nodes(q),end=offset+q.limit;
    const cursorAt=(offset:number)=>encodeURIComponent(JSON.stringify({epoch:this.index.revision,scope:hash,offset}));
    return ClimbingEditorBrowsePageSchema.parse({schemaVersion:1,contract:'rockexplorer.editor-browse.v1',mode:q.mode,
      nodes:nodes.slice(offset,end),nextCursor:end<nodes.length?cursorAt(end):null,
      startCursor:cursorAt(offset),continuations:nodes.slice(offset,end).map((_,i)=>cursorAt(offset+i+1)),
      revision:this.index.revision,filterCatalogVersion:1});
  }
}
