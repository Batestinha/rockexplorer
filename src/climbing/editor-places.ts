import {explorationSummary} from './search-area-exploration.js';
import {spatialCertainty,type Certainty} from './very-rough.js';
import {z} from 'zod';
import {PendingGuideMapsSchema} from './ingestion-preparation.js';
import {FacilityDetailsSchema,type FacilityDetails} from './facility.js';
import {isRopedClimb,ProtectionStyleSchema,type ProtectionStyle} from './roped-model.js';
import {ClimbingRecordSchema,RecordIdSchema,PointSchema,FootprintSchema,DevelopmentStageSchema,type ClimbingRecord} from './model.js';
import {ClimbingExplorerIndex,ClimbingExplorerBoundError,explorerIntersects} from './explorer.js';
import {ClimbingEditorBrowseIndex,ClimbingEditorBrowseQuerySchema,ClimbingCharacteristicReadSchema,EditorBrowseCursorError} from './editor-browse.js';
import {buildMapNodesV1,MAP_PLACE_EXPANSION_ZOOMS} from '../map/hierarchy.js';
import type {CharacteristicReadValue} from './characteristics.js';
import {DisciplineMixSchema,type DisciplineMix} from '../map/discipline-mix.js';
import {fieldVerification,DisplayNameVerificationSchema} from './unverified.js';

/** Shared presentation of canonical places for the editor. Field names retained
 * by existing widgets are views, not another model: the exact record accompanies
 * the view and every revision is the owner's revision. Historical saved codecs
 * remain in their applications and never constrain this active representation. */
export const ClimbingEditorPlaceKindSchema=z.enum(['REGION','AREA','SECTOR','SEARCH_AREA','PLACE','CLIFF','CLIMBING_FACILITY','BOULDER']);
export const ParkingBoundsSchema=z.tuple([z.tuple([z.number().finite(),z.number().finite()]),z.tuple([z.number().finite(),z.number().finite()])]);
/** The owner's map-record opening fields (container-zoom.ts containerOpeningBounds). Every application reads a place's
 * explorer details through this one function, so RockDB and Rockdev open containers from the same box. */
export function placeOpeningFields(details:Record<string,unknown>|undefined):{parkingBounds?:[[number,number],[number,number]];openingBounds?:[[number,number],[number,number]]}{
  const parking=ParkingBoundsSchema.safeParse(details?.parkingBounds).data,opening=ParkingBoundsSchema.safeParse(details?.openingBounds).data;
  return {...(parking?{parkingBounds:parking}:{}),...(opening?{openingBounds:opening}:{})};
}
const Revision=z.number().int().nonnegative().safe();
const Management=z.object({renameMode:z.literal('DIRECT'),deletion:z.union([
  z.object({status:z.literal('ALLOWED'),blockers:z.tuple([])}).strict(),
  z.object({status:z.literal('BLOCKED'),blockers:z.tuple([z.literal('ALREADY_DELETED')])}).strict(),
])}).strict();
const Common={placeId:RecordIdSchema,name:z.string().min(1).max(240),parentPlaceId:RecordIdSchema.nullable(),
  depth:z.number().int().min(0).max(34),lifecycle:DevelopmentStageSchema,source:z.literal('ROCKEXPLORER'),
  aggregateRevision:Revision,geometryRevision:Revision,management:Management,
  createdAt:z.null(),updatedAt:z.string().datetime({offset:true}),record:ClimbingRecordSchema,
  characteristics:z.array(ClimbingCharacteristicReadSchema).max(32),
  prospect:z.object({origin:z.enum(['MANUAL','CANDIDATE']),areaType:z.null(),foundBoulders:z.number().int().nonnegative(),target:z.enum(['BOULDERS','CLIFFS'])}).strict().optional(),
  parkingBounds:ParkingBoundsSchema.optional(),openingBounds:ParkingBoundsSchema.optional(),certainty:z.enum(['PRECISE','APPROXIMATE','ESTIMATED','VERY_UNCERTAIN','UNKNOWN']).optional(),sketch:z.boolean().optional(),obsolete:z.boolean().optional(),unverifiedName:z.boolean().optional(),facility:FacilityDetailsSchema.optional(),protectionStyle:ProtectionStyleSchema.optional(),guideMaps:PendingGuideMapsSchema.optional(),disciplineMix:DisciplineMixSchema.optional()};
export type ClimbingEditorPlaceCommon={placeId:string;name:string;parentPlaceId:string|null;depth:number;
  lifecycle:ClimbingRecord['stage'];source:'ROCKEXPLORER';aggregateRevision:number;geometryRevision:number;
  management:{renameMode:'DIRECT';deletion:{status:'ALLOWED';blockers:[]}|{status:'BLOCKED';blockers:['ALREADY_DELETED']}};
  createdAt:null;updatedAt:string;record:ClimbingRecord;characteristics:CharacteristicReadValue[];
  /** The position is only the arrangement of a guide's sketch around an anchor: drawn so, not surveyed. */
  prospect?:{origin:'MANUAL'|'CANDIDATE';areaType:null;foundBoulders:number;target:'BOULDERS'|'CLIFFS'}|undefined;
  parkingBounds?:[[number,number],[number,number]]|undefined;openingBounds?:[[number,number],[number,number]]|undefined;certainty?:Certainty|undefined;sketch?:boolean|undefined;obsolete?:boolean|undefined;unverifiedName?:boolean|undefined;facility?:FacilityDetails|undefined;protectionStyle?:ProtectionStyle|undefined;guideMaps?:z.infer<typeof PendingGuideMapsSchema>|undefined;disciplineMix?:DisciplineMix|undefined};
export type ClimbingEditorPlace=ClimbingEditorPlaceCommon&(
  {kind:'REGION'|'AREA'|'SECTOR'|'SEARCH_AREA'|'PLACE'|'CLIFF'|'CLIMBING_FACILITY';labelPoint:ClimbingRecord['spatial']['point'];
    footprint:ClimbingRecord['spatial']['footprint'];
    revealChildrenAtZoom:number;groupCounts:{eligible:number;advanced:number}}|
  {kind:'BOULDER';featureKind:'BOULDER';location:ClimbingRecord['spatial']['point'];positionSource:'ROCKEXPLORER'|null;
    originatingCandidateId:null;notes:string});
export const ClimbingEditorPlaceSchema:z.ZodType<ClimbingEditorPlace>=z.discriminatedUnion('kind',[
  z.object({...Common,kind:z.enum(['REGION','AREA','SECTOR','SEARCH_AREA','PLACE','CLIFF','CLIMBING_FACILITY']),labelPoint:PointSchema.nullable(),
    footprint:FootprintSchema.nullable(),revealChildrenAtZoom:z.number().min(0).max(22),
    groupCounts:z.object({eligible:z.number().int().nonnegative(),advanced:z.number().int().nonnegative()}).strict(),
  }).strict(),
  z.object({...Common,kind:z.literal('BOULDER'),featureKind:z.enum(['BOULDER']),location:PointSchema.nullable(),
    positionSource:z.literal('ROCKEXPLORER').nullable(),originatingCandidateId:z.null(),notes:z.string().max(100000)}).strict(),
]);
export const ClimbingEditorAncestorSchema=z.object({placeId:RecordIdSchema,name:z.string(),
  kind:ClimbingEditorPlaceKindSchema,lifecycle:DevelopmentStageSchema,guideMaps:PendingGuideMapsSchema.optional(),verification:DisplayNameVerificationSchema.optional()}).strict();
export const ClimbingEditorPlaceDetailSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.editor-place.v1'),
  requestedId:RecordIdSchema,place:ClimbingEditorPlaceSchema,ancestorChain:z.array(ClimbingEditorAncestorSchema).max(34),revision:z.string()}).strict();
export const ClimbingEditorPlaceMutationSchema=z.object({place:ClimbingEditorPlaceSchema,replayed:z.boolean(),sequence:z.string().regex(/^\d{1,19}$/u)}).strict();
export const ClimbingEditorPlacesQuerySchema=ClimbingEditorBrowseQuerySchema.omit({mode:true,records:true,parentNodeId:true,landmarks:true}).extend({
  view:z.enum(['VIEWPORT','CHILDREN','TREE','INVENTORY']).default('INVENTORY'),
  parent:RecordIdSchema.optional(),root:RecordIdSchema.optional(),maximumDepth:z.coerce.number().int().min(0).max(34).default(34),
  west:z.coerce.number().min(-180).max(180).optional(),south:z.coerce.number().min(-90).max(90).optional(),
  east:z.coerce.number().min(-180).max(180).optional(),north:z.coerce.number().min(-90).max(90).optional(),
  zoom:z.coerce.number().min(0).max(22).default(0),limit:z.coerce.number().int().min(1).max(5000).default(1000),
}).strict().superRefine((q,ctx)=>{
  const bounds=[q.west,q.south,q.east,q.north],count=bounds.filter(n=>n!==undefined).length;
  if(count!==0&&(count!==4||q.west===q.east||q.south!>=q.north!)||q.view==='VIEWPORT'&&count!==4)
    ctx.addIssue({code:'custom',message:'Map bounds must be complete and nonempty'});
});
export type ClimbingEditorPlacesQuery=z.infer<typeof ClimbingEditorPlacesQuerySchema>;
const Coordinate=z.tuple([z.number(),z.number()]);
const NodeCommon={key:z.string(),point:Coordinate,bounds:z.tuple([Coordinate,Coordinate]),
  immediateMemberCount:z.number().int().positive(),underlyingPlaceCount:z.number().int().positive(),
  children:z.array(z.object({key:z.string(),placeId:RecordIdSchema,name:z.string(),kind:ClimbingEditorPlaceKindSchema,
    point:Coordinate,underlyingPlaceCount:z.number().int().positive()}).strict()),nextExpansionZoom:z.number().int().min(0).max(22).nullable()};
export const ClimbingEditorMapNodeSchema=z.discriminatedUnion('kind',[
  z.object({...NodeCommon,kind:z.literal('PLACE'),placeId:RecordIdSchema}).strict(),
  z.object({...NodeCommon,kind:z.literal('COUNT_GROUP')}).strict(),
]);
/** The published editor map node: the presentation's group family and area tags stay in the browser, so readers of
 * rockexplorer.editor-places.v1 keep parsing it. Grouped views failed with 400 once the owner ran 1.17+ (2026-11-12). */
function editorMapNode(node:ReturnType<typeof buildMapNodesV1>[number]):z.input<typeof ClimbingEditorMapNodeSchema>{
  const {children,nextExpansionZoom,...rest}=node;
  const common={key:rest.key,point:rest.point,bounds:rest.bounds,immediateMemberCount:rest.immediateMemberCount,underlyingPlaceCount:rest.underlyingPlaceCount,
    children:children.map(({family:_family,...child})=>child),nextExpansionZoom:nextExpansionZoom===null?null:Math.min(22,Math.ceil(nextExpansionZoom))};
  return rest.kind==='PLACE'?{...common,kind:'PLACE',placeId:rest.placeId}:{...common,kind:'COUNT_GROUP'};
}
export const ClimbingEditorPlacesPageSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.editor-places.v1'),
  places:z.array(ClimbingEditorPlaceSchema).max(5000),nodes:z.array(ClimbingEditorMapNodeSchema).max(5000),
  parentPlaceId:RecordIdSchema.nullable(),truncated:z.boolean(),nextCursor:z.string().max(512).nullable(),revision:z.string()}).strict();
type WorkspaceClimb={record:ClimbingRecord;updatedAt:string};
export type EditorWorkspace={revision:string;places:ClimbingEditorPlace[];access:ClimbingRecord[];ropedClimbs:WorkspaceClimb[];problems:WorkspaceClimb[]};
export const ClimbingEditorWorkspaceSchema:z.ZodType<EditorWorkspace,z.ZodTypeDef,unknown>=z.object({
  revision:z.string(),places:z.array(ClimbingEditorPlaceSchema).max(50_000),
  access:z.array(ClimbingRecordSchema).max(50_000).default([]),
  ropedClimbs:z.array(z.object({record:ClimbingRecordSchema.refine(record=>isRopedClimb(record.kind)),updatedAt:z.string().datetime({offset:true})}).strict()).max(50_000).default([]),
  problems:z.array(z.object({record:ClimbingRecordSchema.refine(record=>record.kind==='PROBLEM'),updatedAt:z.string().datetime({offset:true})}).strict()).max(50_000),
}).strict();
/** The workspace in pages (2.18.0). One answer for everything passed its 30 MiB bound on 2026-12-25; a manifest names
 * one authorized snapshot and its pages are read one after another, each a few MiB, so the catalogue can keep growing
 * and a reader can tell an unchanged snapshot from its token without reading it again.
 * `scope` names the audience the snapshot was built for: two tokens of one scope are an older and a newer state. */
export const EDITOR_WORKSPACE_PAGE_BYTES=4*1024*1024;
const WorkspaceCount=z.number().int().nonnegative().max(50_000);
export const ClimbingEditorWorkspaceManifestSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.editor-workspace-manifest.v1'),
  token:z.string().uuid(),scope:z.string().regex(/^[0-9a-f]{32}$/u),revision:z.string(),pages:z.number().int().min(1).max(4096),
  counts:z.object({places:WorkspaceCount,access:WorkspaceCount,ropedClimbs:WorkspaceCount,problems:WorkspaceCount}).strict(),
  bytes:z.number().int().nonnegative().safe()}).strict();
export type ClimbingEditorWorkspaceManifest=z.infer<typeof ClimbingEditorWorkspaceManifestSchema>;
const WorkspaceClimbSchema=(kind:(record:ClimbingRecord)=>boolean)=>z.object({record:ClimbingRecordSchema.refine(kind),updatedAt:z.string().datetime({offset:true})}).strict();
export type EditorWorkspacePage={schemaVersion:1;contract:'rockexplorer.editor-workspace-page.v1';token:string;page:number;
  places:ClimbingEditorPlace[];access:ClimbingRecord[];ropedClimbs:WorkspaceClimb[];problems:WorkspaceClimb[]};
export const ClimbingEditorWorkspacePageSchema:z.ZodType<EditorWorkspacePage,z.ZodTypeDef,unknown>=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.editor-workspace-page.v1'),
  token:z.string().uuid(),page:z.number().int().nonnegative().max(4095),
  places:z.array(ClimbingEditorPlaceSchema).max(50_000),access:z.array(ClimbingRecordSchema).max(50_000),
  ropedClimbs:z.array(WorkspaceClimbSchema(record=>isRopedClimb(record.kind))).max(50_000),
  problems:z.array(WorkspaceClimbSchema(record=>record.kind==='PROBLEM')).max(50_000)}).strict();
const WORKSPACE_SECTIONS=['places','access','ropedClimbs','problems'] as const;
/** The workspace as serialized pages in a fixed order: places, access, roped climbs, problems. A page closes once it
 * holds `maximumBytes` of records, so only a single record larger than that makes a larger page. */
export function editorWorkspacePages(workspace:EditorWorkspace,token:string,maximumBytes=EDITOR_WORKSPACE_PAGE_BYTES):string[]{
  const pages:string[]=[],encoder=new TextEncoder();
  let parts:Record<typeof WORKSPACE_SECTIONS[number],string[]>={places:[],access:[],ropedClimbs:[],problems:[]},size=0;
  const close=()=>{
    pages.push(`{"schemaVersion":1,"contract":"rockexplorer.editor-workspace-page.v1","token":${JSON.stringify(token)},"page":${pages.length},`+
      WORKSPACE_SECTIONS.map(section=>`"${section}":[${parts[section].join(',')}]`).join(',')+'}');
    parts={places:[],access:[],ropedClimbs:[],problems:[]};size=0;
  };
  for(const section of WORKSPACE_SECTIONS)for(const item of workspace[section]){
    const text=JSON.stringify(item),bytes=encoder.encode(text).length+1;
    if(size&&size+bytes>maximumBytes)close();
    parts[section].push(text);size+=bytes;
  }
  if(size||!pages.length)close();
  return pages;
}
/** Pages read back into one workspace, in the order they were made. The counts must be the manifest's. */
export function editorWorkspaceFromPages(manifest:ClimbingEditorWorkspaceManifest,pages:readonly EditorWorkspacePage[]):EditorWorkspace{
  const workspace:EditorWorkspace={revision:manifest.revision,places:[],access:[],ropedClimbs:[],problems:[]};
  pages.forEach((page,index)=>{
    if(page.token!==manifest.token||page.page!==index)throw Error('Editor workspace page out of order');
    for(const place of page.places)workspace.places.push(place);
    for(const record of page.access)workspace.access.push(record);
    for(const climb of page.ropedClimbs)workspace.ropedClimbs.push(climb);
    for(const problem of page.problems)workspace.problems.push(problem);
  });
  if(pages.length!==manifest.pages||WORKSPACE_SECTIONS.some(section=>workspace[section].length!==manifest.counts[section]))
    throw Error('Editor workspace pages do not add up to their manifest');
  return workspace;
}
export const ClimbingEditorPlaceListEntrySchema=z.object({placeId:RecordIdSchema,name:z.string(),kind:ClimbingEditorPlaceKindSchema,
  source:z.literal('ROCKEXPLORER'),featureKind:z.enum(['BOULDER']).nullable(),lifecycle:DevelopmentStageSchema,
  parentPlaceId:RecordIdSchema.nullable(),depth:z.number().int().min(0).max(34),location:PointSchema.nullable(),hasChildren:z.boolean(),
  characteristics:z.array(ClimbingCharacteristicReadSchema).max(32),guideMaps:PendingGuideMapsSchema.optional(),verification:DisplayNameVerificationSchema.optional(),breadcrumbs:z.array(z.object({placeId:RecordIdSchema,name:z.string(),
    kind:ClimbingEditorPlaceKindSchema.exclude(['BOULDER']),guideMaps:PendingGuideMapsSchema.optional(),verification:DisplayNameVerificationSchema.optional()}).strict()).max(34)}).strict();
export const ClimbingEditorPlaceListSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.editor-place-list.v1'),
  places:z.array(ClimbingEditorPlaceListEntrySchema).max(5000),parentPlaceId:RecordIdSchema.nullable(),
  nextCursor:z.string().max(512).nullable(),revision:z.string()}).strict();

const physical=(r:ClimbingRecord)=>r.kind==='BOULDER';
const placeKind=(r:ClimbingRecord)=>physical(r)?'BOULDER' as const:ClimbingEditorPlaceKindSchema.parse(r.kind);
const isPlace=(r:ClimbingRecord)=>physical(r)||ClimbingEditorPlaceKindSchema.safeParse(r.kind).success;
export class ClimbingEditorPlacesIndex{
  private readonly places=new Map<string,ClimbingEditorPlace>();
  private readonly counts=new Map<string,{eligible:number;advanced:number}>();
  workspace(){
    // Merged records remain in history and their IDs resolve to the survivor.
    // A workspace supplies one editable base per canonical identity.
    const current=[...this.index.records.values()].filter(record=>this.index.resolve(record.id)===record.id);
    const places=current.filter(isPlace).map(record=>this.place(record.id)!);
    const problems=current.filter(record=>record.kind==='PROBLEM')
      .map(record=>({record,updatedAt:this.index.item(record.id)!.updatedAt}));
    if(places.length>50_000||problems.length>50_000)throw new ClimbingExplorerBoundError('Editor workspace exceeds its bound');
    const access=current.filter(record=>['APPROACH','PARKING','PATH_SEGMENT'].includes(record.kind));
    return ClimbingEditorWorkspaceSchema.parse({revision:this.index.revision,places,problems,access,
      ropedClimbs:current.filter(record=>isRopedClimb(record.kind)).map(record=>({record,updatedAt:this.index.item(record.id)!.updatedAt}))});
  }
  constructor(private readonly index:ClimbingExplorerIndex){
    for(const r of index.records.values())if(physical(r)){
      const path=index.item(r.id)!.path,active=!path.some(p=>['BUSTED','ARCHIVED'].includes(index.records.get(p.id)!.stage));
      if(!active)continue;
      for(const part of path.slice(0,-1)){const counts=this.counts.get(part.id)??{eligible:0,advanced:0};
        counts.eligible++;if(r.stage==='DEVELOPMENT_ADVANCED')counts.advanced++;this.counts.set(part.id,counts);}
    }
  }
  place(raw:string):ClimbingEditorPlace|null{
    const id=this.index.resolve(raw),r=id?this.index.records.get(id):undefined;if(!r||!isPlace(r))return null;
    const known=this.places.get(r.id);if(known)return known;
    const item=this.index.item(r.id)!,lineage=item.path.map(p=>this.index.records.get(p.id)!);
    const values=new Map<string,z.infer<typeof ClimbingCharacteristicReadSchema>>();
    for(const value of r.characteristics){
      values.set(value.key,ClimbingCharacteristicReadSchema.parse({...value,resolution:'DIRECT',
        sourceSubject:{kind:'PLACE',subjectId:r.id}}));
    }
    const common={placeId:r.id,name:r.name,parentPlaceId:r.parentId,depth:lineage.length-1,lifecycle:r.stage,source:'ROCKEXPLORER',
      aggregateRevision:r.revision,geometryRevision:r.revision,createdAt:null,updatedAt:item.updatedAt,record:r,characteristics:[...values.values()],
      ...(r.kind==='SEARCH_AREA'?{prospect:{origin:'MANUAL' as const,areaType:null,foundBoulders:(r.searchArea?.target??'BOULDER')==='BOULDER'?explorationSummary(r).discoveries:0,target:r.searchArea?.target==='CLIFF'?'CLIFFS' as const:'BOULDERS' as const}}:{}),
      certainty:spatialCertainty(r.spatial),
      ...(r.spatial.precision==='SKETCH'?{sketch:true}:{}),
      // Awaiting an update from its producer: the shared map fades it and adds the clock badge (obsolete records).
      ...(r.obsolete?{obsolete:true}:{}),
      // Its name is an unverified reading (2.6.1): the shared map labels it "<name> · Unverified".
      ...(fieldVerification(r,'name')??(r.name?undefined:fieldVerification(r,'printedLabel'))?{unverifiedName:true}:{}),
      disciplineMix:this.index.disciplineMix(r.id),
      ...(r.kind==='SECTOR'&&r.container?.guideMaps.status==='PENDING'?{guideMaps:r.container.guideMaps}:{}),
      ...placeOpeningFields(item.details),
      ...(r.kind==='CLIFF'?{protectionStyle:item.details.protectionStyle}:{}),...(r.facility?{facility:r.facility}:{}),
      management:{renameMode:'DIRECT',deletion:r.stage==='ARCHIVED'?{status:'BLOCKED',blockers:['ALREADY_DELETED']}:{status:'ALLOWED',blockers:[]}}};
    const result=ClimbingEditorPlaceSchema.parse(physical(r)?{...common,kind:'BOULDER',featureKind:r.kind,location:r.spatial.point,
      positionSource:r.spatial.point?'ROCKEXPLORER':null,originatingCandidateId:null,notes:r.description}:
      {...common,kind:placeKind(r),labelPoint:r.spatial.point,footprint:r.spatial.footprint,
        revealChildrenAtZoom:MAP_PLACE_EXPANSION_ZOOMS[r.kind as Exclude<ClimbingEditorPlace['kind'],'BOULDER'>],
        groupCounts:this.counts.get(r.id)??{eligible:0,advanced:0}});
    this.places.set(r.id,result);return result;
  }
  detail(id:string){
    const place=this.place(id);if(!place)return null;
    return ClimbingEditorPlaceDetailSchema.parse({schemaVersion:1,contract:'rockexplorer.editor-place.v1',requestedId:id,place,revision:this.index.revision,
      ancestorChain:this.index.item(place.placeId)!.path.slice(0,-1).map(part=>{
        const parent=this.index.records.get(part.id)!,mark=fieldVerification(parent,'name');return {placeId:parent.id,name:parent.name,kind:placeKind(parent),lifecycle:parent.stage,
          ...(parent.kind==='SECTOR'&&parent.container?.guideMaps.status==='PENDING'?{guideMaps:parent.container.guideMaps}:{}),
          ...(mark?{verification:{unverified:[mark]}}:{})};})});
  }
  list(raw:unknown,scopeHash:(value:unknown)=>string){
    const query=ClimbingEditorPlacesQuerySchema.parse(raw),page=this.page(query,scopeHash),parents=new Set<string>();
    for(const record of this.index.records.values())if(isPlace(record)&&record.parentId){
      const lineage=this.index.item(record.id)!.path.map(part=>this.index.records.get(part.id)!);
      if(query.includeBusted!==true&&query.stage!=='BUSTED'&&lineage.some(r=>r.stage==='BUSTED'))continue;
      const archived=lineage.some(r=>r.stage==='ARCHIVED');if(query.archive!=='ALL'&&(query.archive==='ARCHIVED')!==archived)continue;
      parents.add(record.parentId);
    }
    return ClimbingEditorPlaceListSchema.parse({schemaVersion:1,contract:'rockexplorer.editor-place-list.v1',
      parentPlaceId:page.parentPlaceId,nextCursor:page.nextCursor,revision:page.revision,
      places:page.places.map(place=>{const mark=fieldVerification(place.record,'name');return {placeId:place.placeId,name:place.name,kind:place.kind,source:place.source,
        featureKind:place.kind==='BOULDER'?place.featureKind:null,lifecycle:place.lifecycle,parentPlaceId:place.parentPlaceId,depth:place.depth,
        location:place.kind==='BOULDER'?place.location:place.labelPoint,hasChildren:parents.has(place.placeId),characteristics:place.characteristics,
        ...(place.guideMaps?{guideMaps:place.guideMaps}:{}),...(mark?{verification:{unverified:[mark]}}:{}),
        breadcrumbs:this.detail(place.placeId)!.ancestorChain.map(({placeId,name,kind,guideMaps,verification})=>({placeId,name,kind,...(guideMaps?{guideMaps}:{}),...(verification?{verification}:{})}))};})});
  }
  page(raw:unknown,scopeHash:(value:unknown)=>string){
    const query=ClimbingEditorPlacesQuerySchema.parse(raw),{cursor,...scope}=query,hash=scopeHash(scope);
    let offset=0;
    if(cursor){try{const saved=z.object({epoch:z.string(),scope:z.string(),offset:z.number().int().min(0).max(100000)}).strict()
      .parse(JSON.parse(decodeURIComponent(cursor)));if(saved.epoch!==this.index.revision||saved.scope!==hash)throw Error();offset=saved.offset;
    }catch{throw new EditorBrowseCursorError('Places changed; refresh the view');}}
    const parent=query.parent?this.index.resolve(query.parent):null,root=query.root?this.index.resolve(query.root):null;
    const unavailable=query.parent&&!parent||query.root&&!root;
    const nodes=unavailable?[]:new ClimbingEditorBrowseIndex(this.index).nodes({q:query.q,kind:query.kind,stage:query.stage,
      includeBusted:query.includeBusted,archive:query.archive,sort:query.sort,characteristicFilters:query.characteristicFilters,landmarks:'INCLUDE'});
    const bounds=query.west===undefined?undefined:[query.west,query.south!,query.east!,query.north!] as [number,number,number,number];
    const selected=new Set<string>();
    for(const node of nodes){
      const id=node.mapPlaceId;if(!id||selected.has(id))continue;
      const item=this.index.item(id)!;
      if(query.view==='VIEWPORT'&&(this.index.records.get(id)?.searchArea?.consumption?.outcome==='SUCCEEDED'||this.index.records.get(id)?.searchArea?.exploration?.completion||item.path.some(part=>this.index.records.get(part.id)?.stage==='ARCHIVED')))continue;
      if(query.view==='CHILDREN'&&item.parentId!==parent)continue;
      const depth=root?item.path.findIndex(p=>p.id===root):-1;
      if(root&&depth<0||query.view==='TREE'&&item.path.length-1-(root?depth:0)>query.maximumDepth)continue;
      if(bounds&&!explorerIntersects(item,bounds))continue;
      if(this.place(id))selected.add(id);
    }
    const ids=[...selected],slice=ids.slice(offset,offset+query.limit),result=new Map<string,ClimbingEditorPlace>();
    // A map page carries complete parent context. Never orphan a marker by
    // truncating its ancestor chain or invent coordinates for an unlocated place.
    let consumed=0;
    for(const id of slice){const closure=query.view==='VIEWPORT'?this.index.item(id)!.path.map(p=>p.id):[id];
      const extra=closure.filter(id=>!result.has(id)&&this.place(id));
      if(result.size+extra.length>query.limit)break;
      for(const id of extra)result.set(id,this.place(id)!);consumed++;
    }
    const next=offset+consumed,more=next<ids.length;
    if(more&&consumed===0)throw new ClimbingExplorerBoundError('Place limit cannot contain the required parent context');
    const places=[...result.values()];
    return ClimbingEditorPlacesPageSchema.parse({schemaVersion:1,contract:'rockexplorer.editor-places.v1',places,
      nodes:query.view==='VIEWPORT'?buildMapNodesV1(places,query.zoom,{west:query.west!,south:query.south!,east:query.east!,north:query.north!}).map(editorMapNode):[],
      parentPlaceId:parent,revision:this.index.revision,truncated:more,
      nextCursor:more?encodeURIComponent(JSON.stringify({epoch:this.index.revision,scope:hash,offset:next})):null});
  }
}
