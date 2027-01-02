import {canonicalValue} from './canonical-value.js';
import {projectSegments,type SegmentDecision} from './segment-topo.js';
import {activeNoticeCitations,noticeCatalogue,type NoticeCitation} from './notice-citation.js';
import {facetMatcher, facets, qualityOrder, validChoice, type Facet} from './explorer-filters.js';
import {includePath,treeLevel} from './explorer-tree.js';
import {PendingGuideMapsSchema} from './ingestion-preparation.js';
import {TopoPresentationSchema,type TopoPresentation} from '../model.js';
import {characteristicReferences} from './characteristics.js';
import {isClimb,isRopedClimb,ProtectionStyleSchema} from './roped-model.js';
import {routeContext,noUnconditionalGrade,routeSummary,ropedReferences,projectRopedRecord} from './roped-records.js';
import {frenchRouteRank} from './route-grades.js';
import {DisplayNameVerificationSchema,fieldVerification,sha256Hex} from './unverified.js';
import {gradeRank,isProjectGrade} from './grade-normalize.js';
import {z} from 'zod';
import {facilitySearchText,FacilityClimbingFilterSchema,FacilityBoardSchema,FacilityDetailsSchema,matchesFacilityFilters} from './facility.js';
import {isVeryRough,spatialCertainty} from './very-rough.js';
import {climbingRecordName,ClimbingRecordSchema,MediaReferenceSchema,RecordIdSchema,PointSchema,LineSchema,FootprintSchema,DevelopmentStageSchema,type ClimbingRecord} from './model.js';
import {guideLayers,ownerTraces,tracePresentation,mediaForRecord,publicationIndex,publishedMedia,remainingClimbProcessing} from './published-media.js';
import {EXPLORER_RECORD_LIMIT,RecordViewV2Schema,type RecordViewV2} from './record-view.js';
import {recordUnlocated} from './unlocated.js';
import {walkingState,walkView} from './walk-state.js';
import {identityMatches} from './identity-policy.js';
import {guideWalk} from './guide-walk.js';
import {approachPresentation,shownPreferred} from './access-presentation.js';
import {mapSourceIntersectsViewport} from '../map/coverage.js';
import {lineMetres} from '../map/approach-clip.js';
import {approachDerived} from './approach-display.js';
import {accessText,passageTarget,projectPassages} from './access-text.js';
import {matchesDifficulty,routeSearchText,type RouteContext,OPENING_GROUPS,browseParent,byMatches,byRelevance,compareNames,explorerSearch,isMachinePlace,matchesBySector,openingGroup,placeNotKnown,statedQuality,type ChildFacts} from './explorer-browse.js';
import {ClimbingMediaDownloadSchema} from './media.js';
import {disciplineMixes,EMPTY_MIX,type DisciplineMix} from '../map/discipline-mix.js';
import {sourceCredits} from '../source-credits.js';
import type {HierarchyPlace} from '../map/hierarchy.js';
import {siteFrame} from '../map/container-zoom.js';

const BooleanQuery=z.union([z.boolean(),z.enum(['true','false']).transform(value=>value==='true')]);
const choice=(key:Facet)=>z.string().min(1).max(200).refine(text=>validChoice(key,text),'Invalid characteristic filter').optional();
export const ClimbingExplorerQuerySchema=z.object({
  q:z.string().max(240).default(''),source:z.enum(['ROCKDEV','CLIMBING_INGEST','ROCKEXPLORER']).optional(),
  kind:z.string().regex(/^[A-Z_]{1,40}$/u).optional(),parent:RecordIdSchema.optional(),within:RecordIdSchema.optional(),related:RecordIdSchema.optional(),
  mode:z.enum(['TREE','FLAT']).default('FLAT'),sort:z.enum(['NAME','UPDATED','GRADE','QUALITY']).default('NAME'),
  limit:z.coerce.number().int().min(1).max(5000).default(100),offset:z.coerce.number().int().min(0).max(1_000_000).default(0),
  facilityClimbing:FacilityClimbingFilterSchema.optional(),facilityBoard:FacilityBoardSchema.optional(),
  discipline:z.enum(['BOULDERING','ROPED','DWS']).optional(),protectionStyle:ProtectionStyleSchema.optional(),
  minimumGrade:z.string().max(100).optional(),maximumGrade:z.string().max(100).optional(),
  minimumPitches:z.coerce.number().int().min(1).max(100).optional(),maximumPitches:z.coerce.number().int().min(1).max(100).optional(),
  // Optional without a default: strict readers of older versions refuse a coverage or query that names them.
  /** Leave out the places the owner made only to hold a climb nobody has placed. */
  browse:BooleanQuery.optional(),
  outline:BooleanQuery.optional(),
  quality:choice('quality'),landing:choice('landing'),angle:choice('angle'),holds:choice('holds'),
  movement:choice('movement'),traits:choice('traits'),rock:choice('rock'),
  /** Only the climbs nobody has placed. */
  placeUnknown:BooleanQuery.optional(),
  /** The sectors the matching climbs lie in, with their counts, in place of the climbs. */
  group:z.literal('SECTOR').optional(),
  hideEmptyBoulders:BooleanQuery.default(false),bounds:z.string().regex(/^-?[\d.]+,-?[\d.]+,-?[\d.]+,-?[\d.]+$/u).optional(),
}).strict().superRefine((q,ctx)=>{
  if(q.minimumGrade!==undefined||q.maximumGrade!==undefined){
    const rank=q.discipline!=='BOULDERING'?frenchRouteRank:gradeRank;
    if(!q.discipline||q.minimumGrade!==undefined&&rank(q.minimumGrade)===undefined||q.maximumGrade!==undefined&&rank(q.maximumGrade)===undefined||
      q.minimumGrade!==undefined&&q.maximumGrade!==undefined&&rank(q.minimumGrade)!>rank(q.maximumGrade)!)
      ctx.addIssue({code:'custom',message:'Grade filters need a discipline and an ordered valid range'});
  }
  if(q.minimumPitches!==undefined&&q.maximumPitches!==undefined&&q.minimumPitches>q.maximumPitches)ctx.addIssue({code:'custom',message:'Pitch count range is reversed'});
  if(q.bounds){const [w,s,e,n]=q.bounds.split(',').map(Number) as [number,number,number,number];
  if(![w,s,e,n].every(Number.isFinite)||w< -180||w>180||e< -180||e>180||s< -90||n>90||w===e||s>=n)
    ctx.addIssue({code:'custom',message:'Invalid map bounds'});}});
export const ClimbingExplorerItemSchema=z.object({
  view:RecordViewV2Schema.optional(),
  id:RecordIdSchema,parentId:RecordIdSchema.nullable(),kind:z.string(),name:z.string(),description:z.string(),
  // These fields preserve provenance for old callers; neither is an identity.
  source:z.enum(['ROCKDEV','CLIMBING_INGEST','ROCKEXPLORER']),sourceId:RecordIdSchema,subjectId:RecordIdSchema,
  context:z.boolean(),geometry:z.union([PointSchema,LineSchema,FootprintSchema]).nullable(),extent:FootprintSchema.nullable(),
  revision:z.number().int().nonnegative().safe(),updatedAt:z.string().datetime({offset:true}),
  details:z.record(z.unknown()),rootIds:z.array(RecordIdSchema),lifecycle:DevelopmentStageSchema,
  media:z.array(z.object({id:RecordIdSchema,kind:z.enum(['PHOTO','TOPO','SOURCE_MAP','GUIDE_DRAWING']),sha256:z.string().nullable(),byteSize:z.number().nullable(),
    mimeType:z.string().nullable(),status:z.enum(['READY','PENDING']),revisionId:RecordIdSchema.nullable(),attribution:z.string(),
    provider:z.enum(['ROCKDEV','ROCKINGEST','CATALOG']).optional(),assetId:RecordIdSchema.optional(),
    publication:MediaReferenceSchema.shape.publication,imageView:MediaReferenceSchema.shape.imageView,
    preparation:MediaReferenceSchema.shape.preparation,presentation:MediaReferenceSchema.shape.presentation,
    documentaryPhoto:MediaReferenceSchema.shape.documentaryPhoto,
    source:MediaReferenceSchema.shape.source}).strict().refine(m=>!m.documentaryPhoto||(
      m.kind==='PHOTO'&&m.status==='READY'&&m.provider==='CATALOG'&&m.id===m.assetId&&Boolean(m.sha256&&m.byteSize&&m.attribution.trim())&&
      m.mimeType==='image/jpeg'&&!m.revisionId&&!m.source&&!m.publication&&!m.imageView&&!m.preparation&&!m.presentation),
      'A documentary photograph is a cited, ready Catalog photo, not a topo')),
  provenance:z.record(z.unknown()),path:z.array(z.object({id:RecordIdSchema,name:z.string(),kind:z.string(),
    verification:DisplayNameVerificationSchema.optional(),guideMaps:PendingGuideMapsSchema.optional()}).strict()).max(35),
  hasChildren:z.boolean(),hasProblems:z.boolean(),
}).strict();
export type ClimbingExplorerItem=z.infer<typeof ClimbingExplorerItemSchema>;
export const ClimbingExplorerPageSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.explorer-page.v1'),
  items:z.array(ClimbingExplorerItemSchema).max(5000),total:z.number().int().nonnegative(),unlocated:z.number().int().nonnegative(),
  offset:z.number().int().nonnegative(),limit:z.number().int().positive(),revision:z.string(),
  // Sent with group or outline: all matching climbs, and those whose place nobody knows.
  matches:z.number().int().nonnegative().optional(),unplaced:z.number().int().nonnegative().optional()}).strict();
export const ClimbingExplorerSnapshotSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.explorer-snapshot.v1'),
  items:z.array(ClimbingExplorerItemSchema).max(10000),revision:z.string(),createdAt:z.string().datetime(),
  coverage:ClimbingExplorerQuerySchema}).strict();
export const ClimbingExplorerExportPageSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rockexplorer.explorer-export-page.v1'),
  items:z.array(ClimbingExplorerItemSchema).max(5000),revision:z.string(),createdAt:z.string().datetime(),
  offset:z.number().int().nonnegative(),total:z.number().int().nonnegative(),next:z.number().int().nonnegative().nullable()}).strict();
export const ClimbingExplorerResolutionSchema=z.object({revision:z.string(),items:z.array(z.object({
  id:RecordIdSchema,record:ClimbingExplorerItemSchema.nullable()}).strict()).max(40)}).strict();
import type {RecordState} from './record-state.js';
export type ClimbingExplorerEntry={artworkPurposes?:RecordState['artworkPurposes'];regionalParking?:RecordState['regionalParking'];mapPresentations?:RecordState['mapPresentations'];noticeCitations?:NoticeCitation[]|undefined;administrative?:RecordState['administrative'];documentaryPhotos?:ClimbingRecord['media']|undefined;routeHistory?:RecordState['routeHistory'];segments?:SegmentDecision[];topoPanels?:unknown[];ownerTraces?:unknown[];record:ClimbingRecord;updatedAt:string;createdByHuman?:boolean;humanEdited?:boolean;sourceReferences?:ClimbingRecord['sources']};
export class ClimbingExplorerBoundError extends Error{}

/** Saved application projections carried producer-local references. New owner
 * responses carry permanent IDs directly. Keep old offline downloads readable. */
export function explorerReference(item:{source:string;sourceId:string;provenance:Record<string,unknown>},id:string){
  return item.provenance.owner==='ROCKEXPLORER'?id:`${item.source.toLowerCase()}:${item.sourceId}:${id}`;
}
export function explorerRelated(item:{id:string;parentId:string|null;kind:string;details:Record<string,unknown>;rootIds:string[];provenance:Record<string,unknown>},
  owner:{id:string;rootIds:string[];details?:Record<string,unknown>}){
  if(item.parentId===owner.id||(owner.details?.route as {pitchIds?:string[]}|undefined)?.pitchIds?.includes(item.id))return true;
  const climb=item.details.climb as {rockId?:string;routeId?:string}|undefined;
  if(climb?.rockId===owner.id||climb?.routeId===owner.id)return true;
  if(!['PARKING','APPROACH'].includes(item.kind))return false;
  if(item.provenance.owner==='ROCKEXPLORER'){
    if(item.kind==='PARKING'&&item.details.facilityTarget===owner.id)return true;
    const ids=item.kind==='PARKING'?item.details.places:item.details.sectors;
    return Array.isArray(ids)&&ids.includes(owner.id);
  }
  return item.rootIds.some(id=>owner.rootIds.includes(id));
}

type OpeningBox=[[number,number],[number,number]];
/** Natural containers whose opening boxes roll up the place tree. */
const OPENING_CONTAINERS=new Set(['REGION','AREA','SECTOR','CLIFF']);
function ownBox(r:ClimbingRecord):OpeningBox|undefined{
  return siteFrame(r.kind,r.spatial.point?.coordinates,r.spatial.footprint);
}
function unionBox(a:OpeningBox|undefined,b:OpeningBox|undefined):OpeningBox|undefined{
  return !a?b:!b?a:[[Math.min(a[0][0],b[0][0]),Math.min(a[0][1],b[0][1])],[Math.max(a[1][0],b[1][0]),Math.max(a[1][1],b[1][1])]];
}

/** The owner supplies an already authorized, structurally closed graph. Both
 * applications use this presentation and query logic. Aliases are never names,
 * and no matching by coordinates or text creates an identity. */
/** A climb row's details in its parent's record view (2.7.0): readers before 2.7.0 refuse them (the children are strict), so
 * only the owner turns this on, from CLIMBING_VIEW_CHILD_DETAILS, once RockDB, Rockdev and Rockdev's saved offline vaults run
 * 2.7.0. Off, a view lists each child's name, grade and roped facts as before. */
let viewChildDetails=false;
export function setRecordViewChildDetails(on:boolean){viewChildDetails=on;}
/** Whether a view says if the record and each child are placed on the map (2.9.0, `located`): readers before 2.9.0 refuse
 * it (strict), so only the owner turns it on, from CLIMBING_VIEW_LOCATION, once RockDB, Rockdev and its offline vaults run
 * 2.9.0. Off, views are as before. */
let viewLocation=false;
export function setRecordViewLocation(on:boolean){viewLocation=on;}
// Strict ancestry readers ship before legacy unverified labels receive this optional field.
// Public marked-review records always keep the exact displayed name bound to its mark, including after stopping new writes.
let viewNameVerification=false;
export function setRecordViewNameVerification(on:boolean){viewNameVerification=on;}
export function recordViewNameProjection(){return viewNameVerification?'ancestry-marks-v1':'ancestry-safe-legacy-v1';}
function pathLabel(record:ClimbingRecord){
  const mark=record.name?fieldVerification(record,'name'):record.printedLabel?fieldVerification(record,'printedLabel'):undefined;
  if(!mark)return {name:climbingRecordName(record)};
  if(viewNameVerification||record.review==='MARKED_PENDING')
    return {name:climbingRecordName(record),verification:{unverified:[mark]}};
  const printedLabel=record.name&&!fieldVerification(record,'printedLabel')?record.printedLabel:null;
  return {name:climbingRecordName({kind:record.kind,name:'',printedLabel})};
}
function childDetails(child:ClimbingRecord){
  const pitches=child.route?(child.route.pitchIds.length||child.route.statedPitchCount||0):0;
  return {...(child.printedLabel?{printedLabel:child.printedLabel}:{}),...(child.description?{description:child.description}:{}),...(child.characteristics.length?{characteristics:child.characteristics}:{}),
    ...(child.information?.equipment?.length?{equipment:child.information.equipment}:{}),...(pitches>1?{pitchCount:pitches}:{})};
}
/** Where a record's access leads: the places its parkings and approaches serve, by name. */
export type AccessPlace={id:string;kind:string;name:string};
/** A restriction in its source's words, with the place it was stated for. */
type AccessRule=NonNullable<NonNullable<ClimbingRecord['information']>['accessRules']>[number];
export type AccessNotice={placeId:string;placeKind:string;placeName:string;text:string;unverified?:true;
  rule?:AccessRule;citation?:NoticeCitation;guide?:string};
/** Details only a record's own page shows; list and map pages leave them out. */
const PAGE_ONLY_DETAILS=['facilityReferences','accessPlaces','accessNotices','childFacts','guideLayers','historicalRoutes'] as const;
const nodeOf=({id,kind,name}:ClimbingExplorerItem)=>({id,kind,name});
function listDetails(details:Record<string,unknown>){
  const listed={...details};for(const key of PAGE_ONLY_DETAILS)delete listed[key];
  // Sector galleries consume formation summaries. Avoid repeating full
  // drawing geometry on every sibling in the climb list.
  if(listed.climb){delete listed.ownerTraces;delete listed.segmentFrames;}
  return listed;
}
export class ClimbingExplorerIndex{
  readonly records:ReadonlyMap<string,ClimbingRecord>;
  private readonly entries:Map<string,ClimbingExplorerEntry>;
  private readonly variants=new Map<string,string[]>();
  private readonly children=new Map<string,string[]>();
  /** recordUnlocated answers for this graph, shared by every view built from it. */
  private readonly unlocatedMemo=new Map<string,boolean>();
  private located(id:string){return !recordUnlocated(id,this.records,this.children,this.unlocatedMemo);}
  private readonly aliasesById=new Map<string,string[]>();
  private readonly items=new Map<string,ClimbingExplorerItem>();
  private readonly parkingBounds=new Map<string,[[number,number],[number,number]]>();
  private readonly openingBounds=new Map<string,[[number,number],[number,number]]>();
  private mixes:ReadonlyMap<string,DisciplineMix>|undefined;
  private counts:ReadonlyMap<string,RecordViewV2['counts']>|undefined;
  private duplicates:ReadonlyMap<string,RecordViewV2['possibleDuplicates']>|undefined;
  private readonly facilities=new Map<string,NonNullable<RecordState['regionalParking']>[]>();
  private readonly segmentFrames=new Map<string,ReturnType<typeof projectSegments>[]>();
  private readonly arrivals=new Set<string>();
  private readonly standalonePaths=new Set<string>();
  private accessByPlace:ReadonlyMap<string,ClimbingRecord[]>|undefined;
  constructor(entries:readonly ClimbingExplorerEntry[],private readonly aliases:ReadonlyMap<string,string>,readonly revision:string,private readonly originalPhotos?:ReadonlyMap<string,string>){
    if(entries.length>EXPLORER_RECORD_LIMIT||aliases.size>250000)throw Error('Climbing explorer exceeds its bound');
    const readable=new Set(entries.map(e=>e.record.id));
    // Join only after visibility filtering. Neither the decision nor a
    // sibling's photograph can make a suppressed asset readable.
    entries=entries.map(e=>{
      const record=walkView(projectRopedRecord(e.record,readable));
      if(e.noticeCitations)e={...e,noticeCitations:activeNoticeCitations(record,e.noticeCitations)};
      if(!e.documentaryPhotos?.length)return {...e,record};
      const media=record.media.map(m=>{
        const match=e.documentaryPhotos!.find(p=>p.id===m.id&&p.sha256===m.sha256&&p.assetId===m.assetId&&p.revision===m.revision);
        return match?.documentaryPhoto?{...m,documentaryPhoto:match.documentaryPhoto}:m;
      });
      return {...e,record:{...record,media}};
    });
    this.entries=new Map(entries.map(entry=>[entry.record.id,entry]));
    if(this.entries.size!==entries.length)throw Error('Duplicate explorer identity');
    this.records=new Map(entries.map(({record})=>[record.id,record]));
    for(const entry of entries)for(const d of entry.segments??[]){
      try{
        const result=projectSegments(this.records,entry.record.id,d);
        for(const id of result.subjects)this.segmentFrames.set(id,[...this.segmentFrames.get(id)??[],result]);
      }catch{
        // A missing, restricted or changed dependency leaves just the original.
      }
    }
    if(originalPhotos?.size)publicationIndex(this.records,originalPhotos);
    for(const {record} of entries){
      ClimbingRecordSchema.parse(record);
      const base=record.route?.variantOfId;
      if(base&&record.stage!=='ARCHIVED'&&!this.history(record.id)&&this.resolve(record.id)===record.id){
        const ids=this.variants.get(base)??[];
        ids.push(record.id);this.variants.set(base,ids);
      }
      if(record.parentId){if(!this.records.has(record.parentId))throw Error('Explorer graph is not closed');
        // A structural parent permits scoped export without implying arrival.
        // Remove referenced legs below once all candidates are known.
        if(record.kind==='PATH_SEGMENT'&&record.line&&record.stage!=='ARCHIVED'&&this.resolve(record.id)===record.id)
          this.standalonePaths.add(record.id);
        const children=this.children.get(record.parentId)??[];children.push(record.id);this.children.set(record.parentId,children);}
      for(const host of [record.climb?.rockId,record.climb?.routeId])if(host&&host!==record.parentId){
        const children=this.children.get(host)??[];if(!children.includes(record.id))children.push(record.id);this.children.set(host,children);}
    }
    // An exact facility reference is not a sector link. In particular it
    // must not enter walk resolution, route ranking or inherited directions.
    for(const {record:r,regionalParking:f} of entries){
      if(!f||r.kind!=='PARKING'||f.recordId!==r.id||f.revision>r.revision||r.parentId!==f.regionId)continue;
      if(f.basis!==sha256Hex(canonicalValue([r.spatial,r.sectorIds])))continue;
      const target=this.records.get(f.targetId);
      if(!target||target.kind!==f.kind||!target.parentId)continue;
      const area=target.kind==='AREA'?target:this.records.get(target.parentId);
      if(area?.kind!=='AREA'||area.parentId!==f.regionId||![area.id,target.id].includes(f.witnessId))continue;
      const witness=this.records.get(f.witnessId);
      if(!witness?.sources.some(x=>x.sourceId===f.sourceId&&x.guide===f.guide))continue;
      if([r,area,target,this.records.get(f.regionId)].some(x=>!x||x.obsolete||this.resolve(x.id)!==x.id||
          x.stage==='ARCHIVED'||x.stage==='BUSTED'||x.review&&x.review!=='ACCEPTED'))continue;
      for(const id of [r.id,target.id]){
        const list=this.facilities.get(id)??[];list.push(f);this.facilities.set(id,list);
      }
    }
    // Membership is explicit. Never infer it from a coincident endpoint.
    for(const {record:r} of entries)if(r.parentId&&this.records.get(r.parentId)?.kind==='AREA'&&
      (r.kind==='PARKING'&&!r.sectorIds.length||r.kind==='PATH_SEGMENT'&&r.line)&&
      r.spatial.evidenceIds.includes('rockingest:walk:v1')&&r.spatial.evidenceIds.includes('arrival:'+r.parentId)&&
      (r.spatial.evidenceIds.includes('origin:UNLINKED')||r.spatial.evidenceIds.some(k=>k.startsWith('previousAnchor:'))))
      this.arrivals.add(r.id);
    for(const {record:r} of entries)if(r.stage!=='ARCHIVED'&&(r.kind==='APPROACH'||r.route))
      for(const raw of r.route?ropedReferences(r):r.segmentIds){
        const id=this.resolve(raw)??raw;
        this.arrivals.delete(id);
        this.standalonePaths.delete(id);
      }
    for(const {record} of entries){
      if(record.kind!=='PARKING'||record.stage==='ARCHIVED'||!record.spatial.point||this.resolve(record.id)!==record.id)continue;
      const [x,y]=record.spatial.point.coordinates;
      for(const raw of new Set([...record.sectorIds,...(record.parentId?[record.parentId]:[])])){
        const id=this.resolve(raw);if(!id||this.records.get(id)?.kind!=='SECTOR')continue;
        const before=this.parkingBounds.get(id);
        this.parkingBounds.set(id,before?[[Math.min(before[0][0],x),Math.min(before[0][1],y)],
          [Math.max(before[1][0],x),Math.max(before[1][1],y)]]:[[x,y],[x,y]]);
      }
    }
    // A container opens at the box its outline, sector parkings and child containers fill, so a parent's box always
    // holds its children's: a sector framed with its parkings never sits inside a closed area (user 2026-11-19).
    for(const {record} of entries){
      if(record.stage==='ARCHIVED'||this.resolve(record.id)!==record.id)continue;
      if(record.kind==='BOULDER'){
        // Boulders can be the only located members of an unplaced sector.
        // Frame them for browsing without assigning their position to it.
        const parent=record.parentId&&this.records.get(record.parentId);
        if(!parent||parent.kind!=='SECTOR'||ownBox(parent))continue;
      }else if(!OPENING_CONTAINERS.has(record.kind))continue;
      const {point,footprint,precision,horizontalUncertaintyMetres}=record.spatial;
      const frame=siteFrame(record.kind,point?.coordinates,footprint,
        precision==='APPROXIMATE'||precision==='SKETCH'?horizontalUncertaintyMetres:null);
      const box=unionBox(frame,this.parkingBounds.get(record.id));if(!box)continue;
      const seen=new Set<string>();
      for(let id:string|null=record.id;id&&!seen.has(id);){
        seen.add(id);const container=this.records.get(id);if(!container)break;
        if(OPENING_CONTAINERS.has(container.kind))this.openingBounds.set(id,unionBox(this.openingBounds.get(id),box)!);
        id=container.parentId?this.resolve(container.parentId):null;
      }
    }
    for(const [alias,id] of aliases)if(this.records.has(id)){
      const values=this.aliasesById.get(id)??[];values.push(alias);this.aliasesById.set(id,values);
    }
  }
  /** Only a box that reaches past the record's own outline is published; the outline alone already gives the rest. */
  private openingBeyondOutline(r:ClimbingRecord){
    const opening=this.openingBounds.get(r.id),own=ownBox(r);if(!opening)return false;
    return !own||opening[0][0]<own[0][0]||opening[0][1]<own[0][1]||opening[1][0]>own[1][0]||opening[1][1]>own[1][1];
  }
  resolve(id:string){const canonical=this.aliases.get(id)??id;return this.records.has(canonical)?canonical:null;}
  aliasesFor(id:string){const canonical=this.resolve(id);return canonical?[...new Set([canonical,...this.aliasesById.get(canonical)??[]])].sort():[];}
  media(sha:string){
    for(const record of this.records.values())for(const media of record.media)if(media.sha256===sha&&media.status==='READY'){
      // Cached links use this same public read path. A retained provider
      // revision alone cannot authorize an obsolete rendered image.
      if(media.kind==='TOPO'&&!publishedMedia([media],this.records).length)continue;
      const parsed=ClimbingMediaDownloadSchema.safeParse({provider:media.provider,assetId:media.assetId,versionId:media.versionId??null,
        sha256:sha,byteSize:media.byteSize,mimeType:media.mimeType});if(parsed.success)return parsed.data;
    }
    return null;
  }
  /** Presence of recorded gear in the authorized cliff subtree. This never
   * guesses protection from grades, bolts or a different cliff. */
  private history(id:string){
    const r=this.records.get(id);
    return this.entries.get(r?.kind==='PITCH'&&r.climb?.routeId?r.climb.routeId:id)?.routeHistory;
  }
  cliffProtection(id:string):'SPORT'|'TRAD'|'MIXED'|'UNKNOWN'{
    const pending=[...(this.children.get(id)??[])],seen=new Set<string>();let sport=false,trad=false;
    while(pending.length){
      const child=pending.pop()!;if(seen.has(child)||this.history(child))continue;seen.add(child);
      const record=this.records.get(child);if(!record||['ARCHIVED','BUSTED'].includes(record.stage))continue;
      const style=record.information?.disciplines?.[0]?.kind==='DWS'?undefined:record.roped?.protectionStyle;
      sport ||= style==='SPORT'||style==='MIXED';trad ||= style==='TRAD'||style==='MIXED';
      if(sport&&trad)return 'MIXED';
      pending.push(...this.children.get(child)??[]);
    }
    if(sport||trad)return sport?'SPORT':'TRAD';
    // No route records its gear yet: the kinds of routes recorded on the cliff itself.
    const kinds=this.records.get(id)?.cliff?.routeKinds??[];
    sport=kinds.includes('sport');trad=kinds.includes('trad');
    return sport&&trad?'MIXED':sport?'SPORT':trad?'TRAD':'UNKNOWN';
  }
  /** The restrictions that hold for a record: its own, and those of the sectors and areas it lies in or leads to. A region's
   * text often names only some of its sectors, so it stays on the region's page. */
  private accessNotices(r:ClimbingRecord):AccessNotice[]{
    const places=new Map<string,ClimbingRecord>(),notices:AccessNotice[]=[];
    const add=(raw:string|null|undefined)=>{
      const seen=new Set<string>();let place=raw?this.records.get(this.resolve(raw)??''):undefined;
      while(place&&!seen.has(place.id)){
        seen.add(place.id);if(place.id===r.id||['SECTOR','AREA'].includes(place.kind))places.set(place.id,place);
        place=place.parentId?this.records.get(place.parentId):undefined;
      }
    };
    add(r.id);add(r.climb?.sectorId);add(r.sectorId);r.sectorIds.forEach(add);
    // Mirror formationRef when a partial download lacks the loaded formation.
    // Only its typed rules travel to an explicitly owned child, never prose.
    const host=r.parentId?this.records.get(r.parentId):undefined;
    if(host&&['PROBLEM','ROUTE','PITCH'].includes(r.kind)&&['BOULDER','CLIFF'].includes(host.kind)&&
      r.climb?.rockId===host.id&&host.parentId&&host.parentId===r.climb.sectorId&&this.records.get(host.parentId)?.kind==='SECTOR'&&
      host.stage!=='ARCHIVED'&&host.stage!=='BUSTED'&&!host.obsolete&&host.visibility==='PUBLIC'&&
      (!host.review||host.review==='ACCEPTED')&&!r.verification?.unverified.some(m=>
        m.field==='climb'&&(!m.key||m.key==='rockId'||m.key==='sectorId')))places.set(host.id,host);

    for(const place of places.values()){
      const scope={placeId:place.id,placeKind:place.kind,placeName:pathLabel(place).name};
      const seen=new Set<string>();
      // Detail and offline snapshots may be read without their parent records.
      // Preserve each applicable rule independently, even when its wording matches another.
      const citations=this.entries.get(place.id)?.noticeCitations??[];
      for(const rule of place.information?.accessRules??[]){
        const target=passageTarget(rule,place.id);
        if(target&&r.id!==place.id&&(target===place.id||places.get(target)?.parentId!==place.id))continue;
        seen.add(rule.text);
        const citation=citations.find(c=>c.ruleId===rule.id);
        if(rule.kind==='SITE_PRACTICE'&&rule.id==='rockingest:directions')continue;
        const unverified=Boolean(fieldVerification(place,'information','accessRules'));
        if(place.id!==r.id&&(place.stage==='ARCHIVED'||place.stage==='BUSTED'||place.obsolete||
          place.visibility!=='PUBLIC'||place.review==='PENDING'||place.review==='MARKED_PENDING')){
          // Keep the existing legal warning without expanding a restricted parent's projection.
          if(rule.kind!=='SITE_PRACTICE')notices.push({...scope,text:rule.text,...(unverified?{unverified:true as const}:{})});
          continue;
        }
        const guide=noticeCatalogue(rule.sourceId,place.sources);
        notices.push({...scope,text:rule.text,rule,...(citation?{citation}:{}),...(guide?{guide}:{}),
          ...(unverified?{unverified:true as const}:{})});
      }
      if(place===host&&['BOULDER','CLIFF'].includes(place.kind))continue;
      // Preserve the full published record, but don't re-export a selected
      // passage as a current, untyped restriction on linked detail pages.
      const area=place.kind==='AREA'?place:place.kind==='SECTOR'&&place.parentId?places.get(place.parentId):undefined;
      const selection=area?.kind==='AREA'?projectPassages(area.id,place.id,place.description,
        area.information?.accessRules??[],sha256Hex):undefined;
      for(const text of accessText(selection?.current??place.description).notices){
        if(!seen.has(text))notices.push({...scope,text,...(fieldVerification(place,'description')?{unverified:true as const}:{})});
        seen.add(text);
      }
    }
    return notices;
  }
  /** Numbers from a topo or a printed label, the grade's place on its scale and the stated quality of what is listed here. */
  private childFacts(r:ClimbingRecord):Record<string,ChildFacts>{
    const facts:Record<string,ChildFacts>={},topos=new Map<string,number>();
    const children=(this.children.get(r.id)??[]).flatMap(id=>this.records.get(id)??[]).filter(c=>c.stage!=='ARCHIVED'&&!this.history(c.id));
    const hosts=new Set([r,...children.flatMap(c=>c.climb?.rockId?this.records.get(this.resolve(c.climb.rockId)??'')??[]:[])]);
    for(const host of hosts)for(const media of publishedMedia(host.media,this.records)){
      const topo=topos.size;for(const route of media.publication?.routes??[])if(!topos.has(route.climbId))topos.set(route.climbId,topo*1000+route.number);
    }
    for(const child of children){
      const printed=/^\s*(\d{1,4})/u.exec(child.printedLabel??'')?.[1],order=topos.get(child.id)??(printed===undefined?undefined:Number(printed));
      const context=routeContext(child);
      const value=noUnconditionalGrade(child)?undefined:(child.kind==='ROUTE'?routeSummary(child,id=>this.records.get(id)).grade:null)?.value??child.grade?.value;
      const grade=value===undefined?undefined:isRopedClimb(child.kind)?frenchRouteRank(value):gradeRank(value),quality=statedQuality(child.characteristics);
      const own={...(context?{routeContext:context}:{}),...(order!==undefined?{order}:{}),...(grade!==undefined?{grade}:{}),...(quality!==undefined?{quality}:{})};
      if(Object.keys(own).length)facts[child.id]=own;
    }
    return facts;
  }
  private walkEnds(r:ClimbingRecord,navigation:boolean){
    const name=(id:string|null)=>{const place=id?this.records.get(this.resolve(id)??''):undefined;return place&&pathLabel(place).name;};
    const sectorName=name(r.sectorId),parkingName=navigation&&name(r.parkingId);
    return {...(sectorName?{sectorName}:{}),...(parkingName?{parkingName}:{})};
  }
  /** A walk leads to its own sector; a parking to those it serves; a wider place names only the sectors inside it. */
  private accessPlaces(r:ClimbingRecord,access:readonly ClimbingRecord[]):AccessPlace[]{
    const places=new Map<string,AccessPlace>(),own=['PARKING','APPROACH'].includes(r.kind);
    const inside=(place:ClimbingRecord)=>{const seen=new Set<string>();
      for(let at:ClimbingRecord|undefined=place;at&&!seen.has(at.id);at=at.parentId?this.records.get(at.parentId):undefined){if(at.id===r.id)return true;seen.add(at.id);}
      return false;};
    for(const a of own?(r.kind==='PARKING'?[r,...access]:[r]):access)for(const raw of [a.sectorId,...a.sectorIds]){
      const place=raw?this.records.get(this.resolve(raw)??''):undefined;
      if(place&&place.stage!=='ARCHIVED'&&(own||inside(place)))places.set(place.id,{id:place.id,kind:place.kind,name:pathLabel(place).name});
    }
    return [...places.values()];
  }
  /** Whole-place presentation from this authorized owner epoch. Geography,
   * page size and application filters never remove an unlocated descendant
   * from its region's discipline ring. Historical merged and inactive branches
   * contribute nothing; gyms keep their independent map identity. */
  disciplineMix(raw:string):DisciplineMix{
    if(!this.mixes){
      const mixes=new Map<string,DisciplineMix>();
      const active=(r:ClimbingRecord)=>{const seen=new Set<string>();let current:ClimbingRecord|undefined=r;
        while(current){if(seen.has(current.id)||['ARCHIVED','BUSTED'].includes(current.stage))return false;
          seen.add(current.id);current=current.parentId?this.records.get(current.parentId):undefined;}return true;};
      const add=(id:string,ds:readonly ('BOULDERING'|'SPORT'|'TRAD'|'UNKNOWN'|'DWS')[])=>{
        const mix={...mixes.get(id)??EMPTY_MIX};for(const d of ds)mix[d]=(mix[d]??0)+1;mixes.set(id,mix);};
      for(const r of this.records.values()){
        if(this.resolve(r.id)!==r.id||!active(r)||this.history(r.id))continue;
        if(r.kind==='CLIMBING_FACILITY'){
          const place={placeId:r.id,parentPlaceId:r.parentId,name:r.name,kind:r.kind,facility:r.facility};
          mixes.set(r.id,disciplineMixes([place]).get(r.id)??EMPTY_MIX);continue;
        }
        if(r.kind!=='PROBLEM'&&r.kind!=='ROUTE')continue;
        const ds=r.kind==='PROBLEM'?['BOULDERING' as const]:r.information?.disciplines?.[0]?.kind==='DWS'?['DWS' as const]:r.roped?.protectionStyle==='SPORT'?['SPORT' as const]:
          r.roped?.protectionStyle==='TRAD'?['TRAD' as const]:r.roped?.protectionStyle==='MIXED'?['SPORT' as const,'TRAD' as const]:['UNKNOWN' as const];
        let parent=r.parentId;const seen=new Set<string>();
        while(parent&&!seen.has(parent)){seen.add(parent);add(parent,ds);parent=this.records.get(parent)?.parentId??null;}
      }
      this.mixes=mixes;
    }
    return this.mixes.get(this.resolve(raw)??raw)??EMPTY_MIX;
  }
  item(raw:string):ClimbingExplorerItem|null{
    const id=this.resolve(raw);if(!id)return null;
    const cached=this.items.get(id);if(cached)return cached;
    const {record:r,updatedAt,createdByHuman,humanEdited,sourceReferences}=this.entries.get(id)!,path:ClimbingExplorerItem['path']=[],seen=new Set<string>();
    let ancestor:ClimbingRecord|undefined=r;
    while(ancestor){if(seen.has(ancestor.id)||path.length>=35)throw Error('Invalid explorer hierarchy');
      seen.add(ancestor.id);path.unshift({id:ancestor.id,kind:ancestor.kind,...pathLabel(ancestor),...(ancestor.kind==='SECTOR'&&ancestor.container?.guideMaps.status==='PENDING'?{guideMaps:ancestor.container.guideMaps}:{})});ancestor=ancestor.parentId?this.records.get(ancestor.parentId):undefined;}
    // Keep lineage intact. A child can narrow or explicitly decline the
    // parent's assignment, including in an exported subtree without the root.
    const administrative=path.slice().reverse().map(node=>this.entries.get(node.id)?.administrative).find(Boolean);
    const native=this.aliasesFor(id).map(alias=>/^rockdev:([^:]+):(.+)$/u.exec(alias)).find(Boolean),sourceRef=r.sources[0];
    const source=native||createdByHuman?'ROCKDEV':sourceRef?'CLIMBING_INGEST':'ROCKEXPLORER';
    const presented=r.kind==='APPROACH'?approachPresentation(r,this.records):null;
    const geometry=isClimb(r.kind)?null:r.kind==='APPROACH'?(presented?{type:'LineString' as const,coordinates:presented.coordinates}:null):r.kind==='PATH_SEGMENT'?r.line:r.spatial.point;
    const classification=r.approachClassification;
    // Distance, steepness and safety: one rule for the item, the record view and the access cards (approach-display.ts).
    const journey=r.kind==='APPROACH'?walkingState(r,this.records):null;
    const derived=approachDerived(r,!journey?.reviewed&&geometry?.type==='LineString'?lineMetres(geometry.coordinates):null),distance=derived.distanceMetres;
    const resolvedMedia=mediaForRecord(r,this.records);
    const segmentFrames=(this.segmentFrames.get(id)??[]).flatMap(({photo,layer})=>{
      // Inherit only a public original explicitly bound to this exact pitch.
      if(r.kind==='PITCH'&&!resolvedMedia.some(m=>m.id===photo.id))resolvedMedia.push(photo);
      return resolvedMedia.some(m=>m.id===photo.id&&m.assetId===photo.assetId&&m.sha256===layer.source)?[layer]:[];
    });
    const uploads=resolvedMedia.filter(m=>m.kind==='PHOTO'&&m.provider==='ROCKDEV'&&!m.documentaryPhoto);
    const originalPhotoTopos=resolvedMedia.flatMap(m=>m.provider==='ROCKDEV'&&m.publication?.preparationEvidenceId===null&&
      !m.preparation?[{documentId:m.id,photoId:m.publication.viewId,revisionId:m.publication.revisionId,
        photoSha256:m.publication.photoSha256,imageSha256:m.publication.imageSha256}]:[]);
    const holder=this.entries.get(r.climb?r.parentId??'':r.id);
    const layers=guideLayers(r,resolvedMedia,this.records,holder?.topoPanels);
    const traces=ownerTraces(r,resolvedMedia,this.records,holder?.ownerTraces);
    const topo=resolvedMedia.flatMap(media=>media.publication?media.presentation?.routes.filter(route=>route.problemId===r.id).map(route=>({media,route}))??[]:[])[0];
    if(!this.duplicates){const duplicates=new Map<string,RecordViewV2['possibleDuplicates']>();
      for(const match of identityMatches([...this.records.values()]))for(const [id,other] of [[match.leftId,match.rightId],[match.rightId,match.leftId]] as const){
        const record=this.records.get(other)!;
        duplicates.set(id,[...duplicates.get(id)??[],{id:other,name:fieldVerification(record,'name')?'':record.name,evidence:match.evidence}].slice(0,100));}
      this.duplicates=duplicates;
    }
    if(!this.accessByPlace){
      const byPlace=new Map<string,Map<string,ClimbingRecord>>();
      for(const access of this.records.values()){
        if(!['PARKING','APPROACH'].includes(access.kind)||access.stage==='ARCHIVED'||this.resolve(access.id)!==access.id)continue;
        const sectors=access.kind==='PARKING'?access.sectorIds:[access.sectorId];
        for(const linked of new Set([...sectors,access.parentId])){
          const linkedPlace=linked?this.records.get(this.resolve(linked)??''):undefined;
          if(!linkedPlace||!['SECTOR','AREA','REGION'].includes(linkedPlace.kind))continue;
          const ancestry:string[]=[];
          let place:ClimbingRecord|undefined=linkedPlace;
          while(place&&place.stage!=='ARCHIVED'&&!ancestry.includes(place.id)){
            ancestry.push(place.id);
            place=place.parentId?this.records.get(place.parentId):undefined;
          }
          if(place)continue;
          for(const id of ancestry){
            const records=byPlace.get(id)??new Map<string,ClimbingRecord>();
            records.set(access.id,access);
            byPlace.set(id,records);
          }
        }
      }
      // A parking's page lists the walks that start there; a walk's page names its parking.
      const link=(id:string,access:ClimbingRecord)=>{
        const records=byPlace.get(id)??new Map<string,ClimbingRecord>();records.set(access.id,access);byPlace.set(id,records);};
      for(const walk of this.records.values()){
        if(walk.kind!=='APPROACH'||walk.stage==='ARCHIVED'||!walk.parkingId||this.resolve(walk.id)!==walk.id)continue;
        const parking=this.records.get(this.resolve(walk.parkingId)??'');
        if(!parking||parking.stage==='ARCHIVED')continue;
        link(parking.id,walk);link(walk.id,parking);
      }
      this.accessByPlace=new Map([...byPlace].map(([id,records])=>[id,[...records.values()].sort((a,b)=>a.id.localeCompare(b.id))]));
    }
    const currentPresentation=(p:TopoPresentation)=>TopoPresentationSchema.parse({...p,routes:p.routes.map(route=>({...route,
      name:fieldVerification(this.records.get(route.problemId),'name')?null:this.records.get(route.problemId)?.name??null,
      grade:noUnconditionalGrade(this.records.get(route.problemId))||fieldVerification(this.records.get(route.problemId),'grade')?null:this.records.get(route.problemId)?.grade?.value??null}))});
    if(!this.counts){const counts=new Map<string,RecordViewV2['counts']>();
      for(const climb of this.records.values()){
        if(!isClimb(climb.kind)||this.history(climb.id)||climb.stage==='ARCHIVED'||this.resolve(climb.id)!==climb.id)continue;
        const ids=new Set<string>([climb.id]);let parent=climb.parentId;
        while(parent&&!ids.has(parent)){ids.add(parent);parent=this.records.get(parent)?.parentId??null;}
        if([...ids].some(id=>this.records.get(id)?.stage==='ARCHIVED'))continue;
        if(climb.kind==='PITCH'&&climb.climb?.routeId)ids.add(climb.climb.routeId);
        for(const id of ids){const c=counts.get(id)??{climbs:0,problems:0,routes:0,pitches:0};
          if(climb.kind==='PITCH')c.pitches++;else{c.climbs++;if(climb.kind==='PROBLEM')c.problems++;else c.routes++;}counts.set(id,c);}
      }this.counts=counts;
    }
    // Older consumers require id === assetId on a producer citation.
    // V2 view.media supports the full citation and short lists carry
    // the same binding in details, without changing record or replica IDs.
    const guideRole=(m:ClimbingRecord['media'][number])=>m.documentaryPhoto&&m.id!==m.assetId;
    const documentaryPhotos=resolvedMedia.filter(guideRole).map(({id,sha256,documentaryPhoto})=>({id,sha256,documentaryPhoto}));
    const media=resolvedMedia.filter(m=>m.status!=='ARCHIVED').map(m=>({id:m.id,kind:m.kind,sha256:m.sha256??null,
      byteSize:m.byteSize??null,mimeType:m.mimeType??null,status:m.status==='READY'&&m.sha256&&m.byteSize&&m.mimeType?'READY' as const:'PENDING' as const,
      revisionId:m.versionId??null,attribution:m.attribution??'',...(m.provider?{provider:m.provider,assetId:m.assetId}:{}),...(m.source?{source:m.source}:{}),
      ...(m.publication?{publication:m.publication}:{}),...(m.imageView?{imageView:m.imageView}:{}),...(m.preparation?{preparation:m.preparation}:{}),
      ...(m.documentaryPhoto&&!guideRole(m)?{documentaryPhoto:m.documentaryPhoto}:{}),
      ...(m.presentation?{presentation:currentPresentation(m.presentation)}:{})}));
    const context=routeContext(r),summary=r.kind==='ROUTE'?routeSummary(r,id=>this.records.get(id)):null;
    const grade=context?.noUnconditionalGrade?null:summary?.grade??r.grade;
    const history=this.history(id);
    const children=this.children.get(id)??[];
    const link=(key:string)=>{
      const peer=this.records.get(key);
      if(!peer||peer.kind!=='ROUTE'||peer.parentId!==r.parentId||peer.stage==='ARCHIVED'||
        this.history(key)||this.resolve(key)!==key)return [];
      return [{id:key,kind:peer.kind,name:pathLabel(peer).name,
        ...(peer.printedLabel&&!fieldVerification(peer,'printedLabel')?{printedLabel:peer.printedLabel}:{})}];
    };
    const variantBase=r.route?.variantOfId?link(r.route.variantOfId)[0]:undefined;
    const variants=(this.variants.get(id)??[]).flatMap(link);
    const disciplineMix=this.disciplineMix(id);
    const cliffStyle=r.kind==='CLIFF'?this.cliffProtection(id):undefined;
    // Keep an explicit cliff style, but do not invent missing protection for
    // a cliff whose only recorded routes are deep-water solos.
    const omitUnknown=cliffStyle==='UNKNOWN'&&disciplineMix.DWS&&!disciplineMix.UNKNOWN;
    const historicalRoutes=children.flatMap(key=>{
      const child=this.records.get(key);
      return child?.kind==='ROUTE'&&child.stage!=='ARCHIVED'&&this.resolve(key)===key&&this.history(key)?
        [{id:key,name:pathLabel(child).name}]:[];
    });
    const mapPresentations=holder?.mapPresentations?.flatMap(({recordId,revision,mapId,references,display,finding})=>{
      const group=resolvedMedia.filter(m=>m.kind==='SOURCE_MAP'&&m.source?.mapId===mapId);
      if(recordId!==r.id||revision>r.revision||r.visibility!=='PUBLIC'||r.obsolete||r.stage==='ARCHIVED'||
        r.container&&(r.container.guideMaps.status!=='PRESENT'||!r.container.guideMaps.mapIds.includes(mapId))||
        group.length!==references.length||
        group.some(m=>m.status!=='READY'||m.provider!=='CATALOG'||(m.visibility&&m.visibility!=='PUBLIC')||
          !references.some(ref=>ref.id===m.id&&ref.assetId===m.assetId&&ref.revision===m.revision&&
            ref.hash===m.sha256&&canonicalValue(ref.source)===canonicalValue(m.source))))return [];
      return [{recordId,revision,mapId,references,display,finding}];
    });
    // Project only live, complete public groups. Never export private
    // assessment hashes or use an equivalent image in another assignment.
    const artworkPurposes=(holder?.artworkPurposes??[]).flatMap(decision=>{
      const {purpose,mapId,references}=decision;
      if(purpose==='UNCLASSIFIED'||decision.recordId!==r.id||decision.revision>r.revision||
        r.visibility!=='PUBLIC'||r.obsolete||r.stage==='ARCHIVED'||
        r.container&&(r.container.guideMaps.status!=='PRESENT'||!r.container.guideMaps.mapIds.includes(mapId)))return [];
      const members=resolvedMedia.filter(m=>m.kind==='SOURCE_MAP'&&m.source?.mapId===mapId);
      if(members.length!==references.length||!references.every((ref,i)=>{
        const m=members[i];
        return m?.id===ref.id&&m.assetId===ref.assetId&&m.revision===ref.revision&&m.sha256===ref.hash&&
          m.provider==='CATALOG'&&m.status==='READY'&&(!m.visibility||m.visibility==='PUBLIC')&&
          canonicalValue(m.source)===canonicalValue(ref.source);
      }))return [];
      return references.map(({id,hash})=>({mapId,id,hash,purpose}));
    });
    const noticeCitations=this.entries.get(r.id)?.noticeCitations??[];
    const direct=children.filter(key=>!this.history(key)||history&&r.kind==='ROUTE'),details:Record<string,unknown>={...(r.searchArea?{searchArea:r.searchArea}:{}),
      disciplineMix,...(context?{routeContext:context}:{}),
      ...(history?{routeHistory:{status:history.status,reason:history.reason,guide:history.guide}}:{}),
      ...(variantBase?{variantBase}:{}),...(!history&&variants.length?{routeVariants:variants}:{}),
      ...(r.kind==='ROUTE'&&r.printedLabel?{printedLabel:r.printedLabel}:{}),
      ...(historicalRoutes.length?{historicalRoutes}:{}),
      ...(this.parkingBounds.has(r.id)?{parkingBounds:this.parkingBounds.get(r.id)}:{}),
      ...(this.openingBeyondOutline(r)?{openingBounds:this.openingBounds.get(r.id)}:{}),
      // Awaiting an update from its producer: shown, marked (obsolete records, 2026-11-19).
      ...(r.obsolete?{obsolete:r.obsolete}:{}),
      ...(documentaryPhotos.length?{documentaryPhotos}:{}),
      ...(r.review==='MARKED_PENDING'?{review:r.review}:{}),
      // Unverified readings (2026-11-20): the record's marks, and whether its name (the map label) is one.
      ...(r.verification?{verification:r.verification,unverifiedName:Boolean(fieldVerification(r,'name')??(r.name?undefined:fieldVerification(r,'printedLabel')))}:{}),
      certainty:spatialCertainty(r.spatial),approximate:spatialCertainty(r.spatial)!=='PRECISE',sketch:r.spatial.precision==='SKETCH',veryRough:isVeryRough(r.spatial),horizontalUncertaintyMetres:r.spatial.horizontalUncertaintyMetres,
      grade:grade?.value??null,gradeValue:grade?.value??null,gradeSystem:grade?.system??null,
      ...(r.ratings?{ratings:r.ratings,gradeSource:r.ratings.grade.status,communityVotes:r.ratings.grade.voters,
        officialGradeValue:context?.noUnconditionalGrade?null:r.ratings.grade.baseline?.value??null}:{}),
      ...(r.facility?{facility:r.facility}:{}),
      ...(administrative?{administrative}:{}),
      ...(mapPresentations?.length?{mapPresentations}:{}),
      ...(artworkPurposes.length?{artworkPurposes}:{}),
      ...(noticeCitations.length?{noticeCitations}:{}),
      ...(r.information?{information:r.information}:{}),
      ...(r.climb?{climb:{...r.climb,processing:remainingClimbProcessing(r,resolvedMedia,traces.length>0)},nameKnown:Boolean(r.name)}:{}),
      ...(segmentFrames.length?{segmentFrames}:{}),...(layers.length?{guideLayers:layers}:{}),...(traces.length?{ownerTraces:traces}:{}),
      ...(uploads.length&&this.originalPhotos?{uploadedPhotos:uploads.flatMap(m=>
        m.sha256&&this.originalPhotos!.get(m.id)===m.sha256?[{id:m.id,sha256:m.sha256}]:[])}:{}),
      ...(originalPhotoTopos.length?{originalPhotoTopos}:{}),
      topoPreparation:r.media.flatMap(m=>m.preparation?[m.preparation]:[]),
      ...(r.container?{container:r.container}:{}),
      ...(r.roped?{roped:r.roped,...(context?.discipline==='DWS'?{}:{protectionStyle:r.roped.protectionStyle})}:{}),
      ...(cliffStyle&&!omitUnknown?{protectionStyle:cliffStyle}:{}),
      ...(r.route?{route:r.route}:{}),...(r.pitch?{pitch:r.pitch}:{}),...(r.cliff?{cliff:r.cliff}:{}),
      ...(r.gradeConversion?{gradeConversion:r.gradeConversion}:{}),
      ...(summary?{pitchCount:summary.pitchCount,pitchSequenceComplete:summary.complete,lengthMetres:summary.lengthMetres,
        gradeDerived:summary.gradeDerived,lengthDerived:summary.lengthDerived}:{}),
      ...(r.kind==='PROBLEM'&&r.variantOfId?{variantOfId:r.variantOfId}:{}),
      characteristics:[...r.characteristics.map(value=>({...value,resolution:'DIRECT'})),...derived.characteristics],
      ...(this.arrivals.has(r.id)?{arrivalEvidence:true}:{}),
      ...(r.kind==='PARKING'?{places:r.sectorIds,...(r.parkingEstimate?{estimated:true}:{})}:{}),
      ...(r.kind==='APPROACH'?{sectors:[r.sectorId],parkingId:r.parkingId,segmentIds:r.segmentIds,
        // Most guides leave a walk unnamed: every list can then say where it leads.
        ...this.walkEnds(r,journey?.navigation===true),
        ...(r.parkingId&&journey?.blocked?{parkingStartBlocked:true}:{}),
        // Its technical passages (2.8.0), for the map's passage markers in every application.
        ...(r.approachPassages?.length?{passages:r.approachPassages}:{}),
        ...(r.sourceAccess?{sourceAccess:r.sourceAccess}:{}),...(classification?{classification}:{}),preferred:journey?.navigation===true&&shownPreferred(r),tier:journey?.navigation?r.approachPreference?.tier??null:null,
        ...(journey?.reviewed?{journey:{...journey,navigation:journey.navigation&&!!presented}}:{}),
        distanceMetres:distance,...(presented?{connectorRanges:presented.connectorRanges}:{}),
        // 2.4.6: a walk no rule could finish to its sector's border is drawn as delivered and says so (no straight line).
        ...(r.approachTerminal?.outcome==='UNREACHED'&&r.approachTerminal.gapMetres!==null?{endsShortMetres:Math.round(r.approachTerminal.gapMetres)}:{}),
        ...(presented?.unverifiedRanges?{unverifiedRanges:presented.unverifiedRanges}:{})}:{}),
      ...(r.presentation?{mediaOrder:r.presentation.mediaOrder,stableCode:r.presentation.stableCode,
        photoId:r.presentation.photoId,documentId:r.presentation.documentId,numberingPending:r.presentation.numberingPending}:{}),
      topoPresentations:Object.fromEntries(resolvedMedia.flatMap(m=>m.presentation?[[m.id,{...m.presentation,
        routes:m.presentation.routes.map(route=>{const problem=this.records.get(route.problemId);return {...route,
          name:fieldVerification(problem,'name')?null:problem?.name??null,grade:!noUnconditionalGrade(problem)&&!fieldVerification(problem,'grade')&&problem?.grade?shownGrade(problem.grade):null};})}]]:[])),
      ...(isClimb(r.kind)&&topo?{topoId:topo.media.id,number:topo.route.number,
        ...(topo.route.label!==undefined?{label:topo.route.label}:{})}:{}),
    };
    const access=history?[]:this.accessByPlace.get(['REGION','AREA','SECTOR','PARKING','APPROACH'].includes(r.kind)?r.id:r.climb?.sectorId??path.find(a=>a.kind==='SECTOR')?.id??'')??[];
    const destination=['BOULDER','CLIFF'].includes(r.kind)?r.id:r.climb?.rockId;
    const relevant=destination?access.filter(a=>!a.rockIds?.length||a.rockIds.includes(destination)):access;
    const accessPlaces=this.accessPlaces(r,relevant),accessNotices=this.accessNotices(r);
    if(journey?.reviewed||journey?.blocked){
      const status=journey.reviewed?[journey.scope,journey.start+' → '+journey.end,journey.status].join(' · '):'';
      accessNotices.push({placeId:r.id,placeKind:r.kind,placeName:r.name,
        text:[status,journey.blocked?'Directions withheld':!presented?'Disconnected or unavailable path':
          !journey.navigation?'Unverified for navigation':''].filter(Boolean).join(' · ')});
    }
    if(['PARKING','PATH_SEGMENT'].includes(r.kind)&&(r.spatial.evidenceIds.includes('rockingest:walk:v1')||
        r.spatial.evidenceIds.includes('rockingest:parking:v1'))){
      const status=r.spatial.evidenceIds.find(k=>k.startsWith('access:'))?.slice(7)??'UNKNOWN';
      if(status!=='OPEN')accessNotices.push({placeId:r.id,placeKind:r.kind,placeName:r.name,text:'Access · '+status});
    }
    const references=this.facilities.get(r.id);
    if(references){
      if(r.kind==='PARKING')details.facilityTarget=references[0]!.targetId;
      details.facilityReferences=references.map(f=>{
        const linked=this.records.get(r.kind==='PARKING'?f.targetId:f.recordId)!;
        return {id:linked.id,kind:linked.kind,name:pathLabel(linked).name,guide:f.guide,
          history:{text:f.history.text,guide:f.history.guide},visiting:{status:f.visiting.status,text:f.visiting.text}};
      });
    }
    if(accessPlaces.length)details.accessPlaces=accessPlaces;
    if(accessNotices.length)details.accessNotices=accessNotices;
    if(['REGION','AREA','SECTOR','CLIFF','BOULDER'].includes(r.kind)){const facts=this.childFacts(r);if(Object.keys(facts).length)details.childFacts=facts;}
    const walks:NonNullable<RecordViewV2['walks']>={};
    for(const a of [...relevant,...(r.kind==='APPROACH'?[r]:[])])if(a.kind==='APPROACH'){
      const route=approachPresentation(a,this.records);
      if(route){
        const state=walkingState(a,this.records);
        // An evidence-only trace has no actionable turns, even in a saved guide.
        if(!state.navigation){
          const to=route.coordinates.length-1;
          walks[a.id]={coordinates:route.coordinates,legs:[{from:0,to,instruction:'UNVERIFIED',metres:lineMetres(route.coordinates)}]};
        }else walks[a.id]=guideWalk(route);
      }
    }
    const view:RecordViewV2={contract:'rocksuite.record-view.v2',record:{...r,media:publishedMedia(r.media,this.records).map(m=>{
        if(!guideRole(m))return m;
        const {documentaryPhoto:_,...recordPhoto}=m;return recordPhoto;
      }),...(r.climb?{climb:{...r.climb,processing:remainingClimbProcessing(r,resolvedMedia,traces.length>0)}}:{})},
      credits:sourceCredits({source,provenance:{owner:'ROCKEXPLORER',sources:sourceReferences??r.sources,createdByHuman,humanEdited}}),
      media:tracePresentation(resolvedMedia,traces).map(m=>({...m,...(m.presentation?{presentation:currentPresentation(m.presentation)}:{})})),
      ancestors:path.filter(p=>p.id!==r.id).map(p=>({...p,kind:this.records.get(p.id)!.kind})),counts:this.counts.get(r.id)??{climbs:0,problems:0,routes:0,pitches:0},
      ...(viewLocation?{located:this.located(r.id)}:{}),
      children:[...new Set([...direct,...r.route?.pitchIds??[]])].flatMap(id=>{const child=this.records.get(id);
        return child&&child.stage!=='ARCHIVED'&&this.resolve(id)===id?[{id:child.id,kind:child.kind,name:climbingRecordName(child),grade:noUnconditionalGrade(child)?null:child.grade?.value??null,...(child.roped?{roped:child.roped}:{}),
           ...(child.verification?{verification:child.verification}:{}),
          ...(child.kind==='SECTOR'&&child.container?.guideMaps.status==='PENDING'?{guideMaps:child.container.guideMaps}:{}),
          ...(child.review==='MARKED_PENDING'?{review:child.review}:{}),
          ...(child.climb?.processing?.some(p=>p.source||p.sourceAssessment)?{processing:remainingClimbProcessing(child)}:{}),
          ...(viewChildDetails?childDetails(child):{}),
          ...(viewLocation?{located:this.located(child.id)}:{})}]:[];}),
      access:relevant,...(Object.keys(walks).length?{walks}:{}),
      capabilities:{editFactsIn:'ROCKDEV',voteIn:'ROCKDB',editStartingGrade:r.ratings?.grade.editableInRockDev??false,editQuality:false},
      unresolvedSourceFields:r.sourceResolution?.unresolved??[],possibleDuplicates:this.duplicates.get(r.id)??[]};
    const item:ClimbingExplorerItem={view,id:r.id,parentId:r.parentId,kind:r.kind,name:climbingRecordName(r),description:r.description,
      source,sourceId:native?.[1]??sourceRef?.sourceId??r.id,subjectId:native?.[2]??sourceRef?.subjectId??r.id,
      context:r.generated,geometry,extent:isClimb(r.kind)||r.kind==='PATH_SEGMENT'?null:r.spatial.footprint,revision:r.revision,updatedAt,details,media,
      rootIds:path.filter(p=>['REGION','AREA','SECTOR'].includes(p.kind)).map(p=>p.id),lifecycle:r.stage,
      provenance:{owner:'ROCKEXPLORER',sources:sourceReferences??r.sources,...(createdByHuman!==undefined?{createdByHuman}:{}),
        ...(humanEdited!==undefined?{humanEdited}:{}),...(r.discoveryOrigins?.length?{discoveryOrigins:r.discoveryOrigins}:{}),generated:r.generated,aliases:this.aliasesFor(id)},path,
      hasChildren:direct.some(child=>this.records.get(child)?.kind!=='PATH_SEGMENT'||this.arrivals.has(child)),
      hasProblems:direct.some(child=>isClimb(this.records.get(child)?.kind??''))};
    this.items.set(id,item);return item;
  }
  page(raw:unknown){return this.filteredPage(raw,false);}
  private filteredPage(raw:unknown,forExport:boolean){
    const q=ClimbingExplorerQuerySchema.parse(raw),parent=q.parent?this.resolve(q.parent):null,
      within=q.within?this.resolve(q.within):null,related=q.related?this.resolve(q.related):null;
    const directPlaces=q.browse===true&&q.mode==='FLAT'&&!q.outline&&!q.related&&!q.group;
    const search=explorerSearch(q.q,{directPlaces}),ranks=new Map<string,number>();
    const accepts=facetMatcher(q,id=>this.item(id)??undefined);
    const items=(q.parent&&!parent||q.within&&!within||q.related&&!related)?[]:[...this.records.keys()].flatMap(id=>{
      const item=this.item(id)!;if(item.details.routeHistory)return [];
      if(!includePath(item,!!search,q.kind)&&!(forExport&&within&&this.standalonePaths.has(id)))return [];
      if(q.browse&&item.context&&isMachinePlace(item)||q.placeUnknown&&!placeNotKnown(item))return [];
      if(search){const rank=search(item,`${routeSearchText(item.details.routeContext as RouteContext|undefined)} ${item.description} ${this.records.get(id)!.climb?.locationHint?.description??''} ${facilitySearchText(this.records.get(id)!.facility)}`);
        if(rank===null)return [];ranks.set(id,rank);}
      if(q.kind&&item.kind!==q.kind||q.source&&item.source!==q.source&&!(q.source==='CLIMBING_INGEST'&&this.records.get(id)!.sources.length))return [];
      if(!accepts(item)||!matchesClimbingFilters(item,q))return [];
      if(!q.outline&&q.mode==='TREE'&&((q.browse?browseParent(item):item.parentId)!==parent||!parent&&(['PARKING','APPROACH'].includes(item.kind)||q.browse&&placeNotKnown(item))))return [];
      if(q.hideEmptyBoulders&&['BOULDER'].includes(item.kind)&&!item.hasProblems)return [];
      // Access lives beside its sector; it is still within the sector it serves.
      if(within&&!item.path.some(p=>p.id===within)){const r=this.records.get(id)!;
        if(!(r.kind==='PARKING'&&(r.sectorIds.includes(within)||item.details.facilityTarget===within))&&!(r.kind==='APPROACH'&&r.sectorId===within))return [];}
      if(related){const r=this.records.get(id)!;
        if(item.parentId!==related&&r.climb?.rockId!==related&&r.climb?.routeId!==related&&!this.records.get(related)?.route?.pitchIds.includes(r.id)&&!(r.kind==='PARKING'&&(r.sectorIds.includes(related)||item.details.facilityTarget===related))&&!(r.kind==='APPROACH'&&r.sectorId===related))return [];}
      if(q.bounds&&!explorerIntersects(item,q.bounds.split(',').map(Number) as [number,number,number,number]))return [];
      return [item];
    });
    if(q.outline)return this.treePage(items,q);
    const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
    // Grades sort by their place on the scale, a range by its lower grade; grades off the scale follow, by text.
    const gradeKey=(item:ClimbingExplorerItem):[number,string]=>{const v=typeof item.details.gradeValue==='string'?item.details.gradeValue:null;
      if(v===null)return [Number.MAX_SAFE_INTEGER,'\uffff'];if(isProjectGrade(v))return [Number.MAX_SAFE_INTEGER-2,v];
      const rank=isRopedClimb(item.kind)?frenchRouteRank(v):gradeRank(v);return [rank??Number.MAX_SAFE_INTEGER-1,v];};
    const byGrade=(a:ClimbingExplorerItem,b:ClimbingExplorerItem)=>{const x=gradeKey(a),y=gradeKey(b);return x[0]-y[0]||compare(x[1],y[1]);};
    const quality=(item:ClimbingExplorerItem)=>qualityOrder(item.details);
    const opening=q.browse&&q.mode==='TREE'&&!parent,group=(item:ClimbingExplorerItem)=>opening?OPENING_GROUPS.indexOf(openingGroup(item.kind)):0;
    if(search&&q.sort==='NAME')items.sort((a,b)=>byRelevance({...nodeOf(a),rank:ranks.get(a.id)!},{...nodeOf(b),rank:ranks.get(b.id)!}));
    else items.sort((a,b)=>group(a)-group(b)||(q.sort==='UPDATED'?compare(b.updatedAt,a.updatedAt):q.sort==='GRADE'?byGrade(a,b):q.sort==='QUALITY'?quality(b)-quality(a):0)||
      compareNames(a.name,b.name)||compare(a.id,b.id));
    if(q.group)return this.sectorPage(items,q);
    return {schemaVersion:1 as const,contract:'rockexplorer.explorer-page.v1' as const,items:items.slice(q.offset,q.offset+q.limit).map(({view,details,...summary})=>({...summary,details:listDetails(details)})),
      total:items.length,unlocated:items.filter(i=>!i.geometry&&!i.extent).length,offset:q.offset,limit:q.limit,revision:this.revision};
  }
  treePage(items:readonly Omit<ClimbingExplorerItem,'view'>[],q:z.infer<typeof ClimbingExplorerQuerySchema>){
    const filtered=!!(q.q||q.kind||q.source||q.discipline||q.protectionStyle||q.minimumPitches||q.maximumPitches||
      q.bounds||q.facilityBoard||q.facilityClimbing||facets.some(key=>q[key]));
    const level=treeLevel<ClimbingExplorerItem>(q.parent&&!this.resolve(q.parent)?[]:items,id=>this.item(id)??undefined,{
      parent:q.parent?this.resolve(q.parent):null,within:q.within?this.resolve(q.within):null,filtered,
      kind:q.kind,search:!!q.q.trim(),hideEmpty:q.hideEmptyBoulders});
    return {schemaVersion:1 as const,contract:'rockexplorer.explorer-page.v1' as const,
      items:level.items.slice(q.offset,q.offset+q.limit).map(({view,details,...summary})=>({...summary,details:listDetails(details)})),
      total:level.items.length,unlocated:level.items.filter(i=>!i.geometry&&!i.extent).length,offset:q.offset,limit:q.limit,
      revision:this.revision,matches:level.matches,unplaced:level.unplaced};
  }
  /** One page of the sectors the given climbs lie in, those with the most matches first. */
  sectorPage(items:readonly Pick<ClimbingExplorerItem,'id'|'kind'|'name'|'parentId'|'path'>[],q:{kind?:string|undefined;offset:number;limit:number}){
    const found=matchesBySector(items,q.kind),groups=found.groups.map(g=>({...g,name:this.item(g.id)!.name})).sort(byMatches);
    return {schemaVersion:1 as const,contract:'rockexplorer.explorer-page.v1' as const,items:groups.slice(q.offset,q.offset+q.limit).map(g=>{
      const {view:_view,details,...summary}=this.item(g.id)!;return {...summary,details:{...listDetails(details),matches:g.matches}};}),
      total:groups.length,unlocated:groups.filter(g=>{const i=this.item(g.id)!;return !i.geometry&&!i.extent;}).length,offset:q.offset,limit:q.limit,revision:this.revision,
      matches:found.matches,unplaced:found.unplaced};
  }
  private selection(raw:unknown,maximum:number,district?:readonly string[]){
    const q=ClimbingExplorerQuerySchema.parse(raw),selected=new Set<string>();
    // A selected path is itself a download target. Request its kind only
    // inside the export, keeping normal browse suppression and every filter.
    const root=q.within?this.records.get(this.resolve(q.within)??''):undefined;
    const scope=root?.kind==='PATH_SEGMENT'&&!q.kind&&root.stage!=='ARCHIVED'?{...q,kind:root.kind}:q;
    if(district){
      if(district.length>maximum)throw new ClimbingExplorerBoundError('Explorer snapshot exceeds its bound');
      for(const id of district)for(const p of this.item(id)?.path??[])selected.add(p.id);
    }else for(let offset=0;;offset+=5000){
      const page=this.filteredPage({...scope,mode:'FLAT',offset,limit:5000,hideEmptyBoulders:false},true);
      if(page.total>maximum)throw new ClimbingExplorerBoundError('Explorer snapshot exceeds its bound');
      for(const item of page.items)for(const p of item.path)selected.add(p.id);
      if(offset+page.items.length>=page.total)break;
    }
    // Bind facility downloads to the selected scope, not an ancestor
    // pulled in just for breadcrumbs on a sibling download.
    if(root)for(const ref of this.facilities.get(root.id)??[])
      selected.add(root.kind==='PARKING'?ref.targetId:ref.recordId);
    // Routes carry their ordered pitches, shared pitch owners, and start/descent
    // paths as one offline unit. Only references in this authorized graph enter.
    // Retain linked history for saved guides without recommending it in active lists.
    for(const [id,entry] of this.entries)if(entry.routeHistory&&entry.record.stage!=='ARCHIVED'&&
      entry.record.parentId&&selected.has(entry.record.parentId)&&this.resolve(id)===id)selected.add(id);
    const pending=[...selected];
    for(let i=0;i<pending.length;i++){
      const record=this.records.get(pending[i]!);if(!record)continue;
      for(const id of [...ropedReferences(record),...this.variants.get(record.id)??[],...characteristicReferences(record),...this.item(record.id)?.path.map(p=>p.id)??[]])if(this.records.has(id)&&!selected.has(id)){
        selected.add(id);pending.push(id);
        if(selected.size>maximum*2)throw new ClimbingExplorerBoundError('Route closure exceeds snapshot bound');
      }
    }
    // Access is included because it serves an included sector, never merely
    // because it shares a broad region with the selected place.
    for(const r of this.records.values()){
      if(r.kind==='PARKING'&&r.sectorIds.some(id=>selected.has(id)))selected.add(r.id);
      if(r.kind==='APPROACH'&&r.sectorId&&(selected.has(r.sectorId)||selected.has(r.id))){
        selected.add(r.id);if(r.parkingId)selected.add(r.parkingId);
        for(const id of [...r.segmentIds,...r.rockIds??[]])if(this.records.has(id))selected.add(id);
      }
    }
    for(const id of [...selected])for(const p of this.item(id)?.path??[])selected.add(p.id);
    return [...selected].sort();
  }
  snapshot(raw:unknown,district?:readonly string[]){
    const q=ClimbingExplorerQuerySchema.parse(raw),selected=this.selection(q,5000,district);
    if(selected.length>10000)throw new ClimbingExplorerBoundError('Explorer snapshot exceeds its bound');
    return {schemaVersion:1 as const,contract:'rockexplorer.explorer-snapshot.v1' as const,
      items:selected.flatMap(id=>this.item(id)??[]),revision:this.revision,createdAt:new Date().toISOString(),coverage:q};
  }
  /** Paginated owner closure for large collections. Callers retain pages only
   * when every page has the same authorized revision, never a mixed snapshot. */
  exportPage(raw:unknown,district?:readonly string[]){
    const q=ClimbingExplorerQuerySchema.parse(raw),selected=this.selection(q,50000,district),end=Math.min(q.offset+q.limit,selected.length);
    return {schemaVersion:1 as const,contract:'rockexplorer.explorer-export-page.v1' as const,
      items:selected.slice(q.offset,end).flatMap(id=>this.item(id)??[]),revision:this.revision,createdAt:new Date().toISOString(),
      offset:q.offset,total:selected.length,next:end<selected.length?end:null};
  }
}

/** Shared online/offline filtering; range grades compare by their lower bound. */
export function matchesClimbingFilters(item:Pick<ClimbingExplorerItem,'kind'|'details'>,q:Pick<z.infer<typeof ClimbingExplorerQuerySchema>,'discipline'|'protectionStyle'|'minimumGrade'|'maximumGrade'|'minimumPitches'|'maximumPitches'|'facilityClimbing'|'facilityBoard'>){
  if(!matchesFacilityFilters(FacilityDetailsSchema.safeParse(item.details.facility).data,q))return false;
  if(!matchesDifficulty(item.kind,item.details,q,frenchRouteRank,gradeRank))return false;
  if(q.minimumPitches!==undefined||q.maximumPitches!==undefined){const count=item.details.pitchCount;
    if(typeof count!=='number'||q.minimumPitches!==undefined&&count<q.minimumPitches||q.maximumPitches!==undefined&&count>q.maximumPitches)return false;
  }
  return true;
}

export function explorerIntersects(item:ClimbingExplorerItem,[west,south,east,north]:[number,number,number,number]):boolean{
  if(west>east)return explorerIntersects(item,[west,south,180,north])||explorerIntersects(item,[-180,south,east,north]);
  // The label may be independently sourced outside a partial or disjoint extent.
  if(item.geometry?.type==='Point'){
    const [x,y]=item.geometry.coordinates;
    if(x>=west&&x<=east&&y>=south&&y<=north)return true;
  }
  const geometry=item.extent??item.geometry;if(!geometry)return false;
  if(geometry.type==='Polygon'||geometry.type==='MultiPolygon')return mapSourceIntersectsViewport({coverage:geometry},{west,south,east,north});
  const inside=([x,y]:[number,number])=>x>=west&&x<=east&&y>=south&&y<=north;
  if(geometry.type==='Point')return inside(geometry.coordinates);
  for(let i=1;i<geometry.coordinates.length;i++){
    const a=geometry.coordinates[i-1]!,b=geometry.coordinates[i]!;if(inside(a)||inside(b))return true;
    // Liang–Barsky clipping includes lines crossing a viewport without a vertex inside.
    let low=0,high=1;const dx=b[0]-a[0],dy=b[1]-a[1];
    for(const [p,q] of [[-dx,a[0]-west],[dx,east-a[0]],[-dy,a[1]-south],[dy,north-a[1]]] as [number,number][]){
      if(p===0){if(q<0){low=1;high=0;break;}}else if(p<0)low=Math.max(low,q/p);else high=Math.min(high,q/p);}
    if(low<=high)return true;
  }
  return false;
}

/** A grade as people read it: a source that states no system shows its value alone, never the placeholder. */
export function shownGrade(grade:{system:string;value:string}){
  // Font is the house scale (every boulder grade resolves to it), so it is shown bare, as unspecified grades were.
  return grade.system==='UNSPECIFIED'||grade.system==='Font'?grade.value:[grade.system,grade.value].join(' ');
}
