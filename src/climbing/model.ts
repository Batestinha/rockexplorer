import {reversedLeg} from './walk-state.js';
import {z} from 'zod';
import {CONTAINER_DEFINITIONS} from './container-definitions.js';
import {DiscoveryOriginSchema} from './discovery-provenance.js';
import {SearchAreaDetailsSchema} from './place-domain.js';
import {CharacteristicMutationValueSchema,characteristicReferences} from './characteristics.js';
import {RecordInformationSchema,recordInformationIssues} from './record-information.js';
import {TopoPresentationSchema} from '../model.js';
import {ApproachSectionSchema,joinApproachCoordinates,segmentWalk} from './approach-network.js';
import {CoordinateSchema,PointSchema} from './source-common.js';
import {ApproachTerminalSchema,continuousTerminalLine} from './approach-terminal.js';
import {AccessMetadataSchema} from './access-metadata.js';
import {ObsoleteSchema} from './obsolete-mark.js';
import {VerificationSchema} from './unverified.js';
import {SourceAccessEstimateSchema} from './access-notes.js';

const ComparisonSha=z.string().regex(/^[a-f0-9]{64}$/u);
/** One Valhalla comparison of a PATH_SEGMENT's geometry against the pinned pedestrian graph.
 * TRACE: chunk `first`..`last` of the compared source stretch, outcome GUIDEBOOK (kept) or ALIGNED (matched).
 * ROUTE: a connector between two known endpoints (first 0, last 1), outcome ROUTED or a definite NO_ROUTE.
 * `traceSha256` is the sha256 of the canonical JSON of the compared coordinates (the chunk, or [from, to]). */
/** How a sector's preferred approach was decided (approach-preference.ts). */
export const ApproachPreferenceBasisSchema=z.enum(['SOURCE_STATED','SINGLE_CANDIDATE','COMPUTED','COMPUTED_EXPOSURE_UNKNOWN','NOT_CANDIDATE','NO_TERRAIN']);
export const TraceComparisonSchema=z.object({mode:z.enum(['TRACE','ROUTE']).optional(),proofSha256:ComparisonSha,
  graphSha256:ComparisonSha.nullable(),chunkId:z.string().uuid().optional(),
  first:z.number().int().nonnegative(),last:z.number().int().positive(),traceSha256:ComparisonSha.optional(),
  outcome:z.enum(['GUIDEBOOK','ALIGNED','ROUTED','NO_ROUTE']),
  /** Rules 7 (2.11.0): the stretches of this TRACE chunk that stay the guide's drawing, and why (compareGuideTraceWithGaps);
   * vertex indices into the chunk. Absent before rules 7. */
  gaps:z.array(z.object({first:z.number().int().nonnegative(),last:z.number().int().positive(),
    reason:z.enum(['NO_NETWORK_LINK','DETOUR_TOO_LONG','OFF_NETWORK'])}).strict()).max(512).optional()}).strict().superRefine((c,ctx)=>{
  if((c.mode==='ROUTE')!==['ROUTED','NO_ROUTE'].includes(c.outcome))ctx.addIssue({code:'custom',message:'A comparison outcome must belong to its mode'});
  if(c.last<=c.first)ctx.addIssue({code:'custom',message:'A comparison covers at least one edge'});
  if(c.gaps&&(c.mode==='ROUTE'||c.gaps.some(g=>g.last<=g.first||g.last>c.last-c.first)))
    ctx.addIssue({code:'custom',message:'Gaps belong to a TRACE chunk and lie within it'});
});
export type TraceComparison=z.infer<typeof TraceComparisonSchema>;
import {RopedClimbSchema,RouteStructureSchema,PitchStructureSchema,CliffDetailsSchema,isClimb,isRopedClimb,routePathReferences} from './roped-model.js';
import {RouteGradeConversionSchema} from './route-grades.js';
import {FacilityDetailsSchema} from './facility.js';
import {ClimbDetailsSchema,ClimbOmissionSchema} from './climb-details.js';
import {ResolvedRatingsSchema} from './ratings.js';
import {TopoPublicationV2Schema} from './topo-publication.js';
import {ContainerPreparationSchema,ApproachClassificationSchema,TopoPreparationSchema} from './ingestion-preparation.js';
import {ApproachMetricsSchema,type ApproachMetrics} from './approach-metrics.js';
import {ApproachPassagesSchema} from './approach-passages.js';
export {ApproachMetricsSchema,type ApproachMetrics};
export {CoordinateSchema,PointSchema} from './source-common.js';

/** IDs are opaque and permanent. Old links are aliases, never display names. */
export const RecordIdSchema=z.string().min(1).max(512).regex(/^[^\s\x00-\x1f\x7f]+$/u);
export const RevisionSchema=z.number().int().nonnegative().safe();
export const LineSchema=z.object({type:z.literal('LineString'),coordinates:z.array(CoordinateSchema).min(2).max(65_536)}).strict();
const RingSchema=z.array(CoordinateSchema).min(4).max(65_536).refine(ring=>{
  const first=ring[0]!,last=ring[ring.length-1]!;return first[0]===last[0]&&first[1]===last[1];
},'A polygon ring must be closed');
export const PolygonSchema=z.object({type:z.literal('Polygon'),coordinates:z.array(RingSchema).min(1).max(128)}).strict();
export const MultiPolygonSchema=z.object({type:z.literal('MultiPolygon'),coordinates:z.array(PolygonSchema.shape.coordinates).min(1).max(4096)}).strict();
export const FootprintSchema=z.union([PolygonSchema,MultiPolygonSchema]);
/** Access to protected media and retained source evidence. Climbing records themselves are public. */
export const VisibilitySchema=z.enum(['PRIVATE','MEMBERS','PUBLIC']);
export type Visibility=z.infer<typeof VisibilitySchema>;
export const DevelopmentStageSchema=z.enum(['SCOUTED','DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED','BUSTED','ARCHIVED']);
export const ClimbingKindSchema=z.enum(['REGION','AREA','SECTOR','SEARCH_AREA','PLACE','BOULDER','PROBLEM','CLIFF','ROUTE','PITCH','CLIMBING_FACILITY','PARKING','APPROACH','PATH_SEGMENT']);
export type ClimbingKind=z.infer<typeof ClimbingKindSchema>;
/** The organizational hierarchy has exactly three levels. Source terminology
 * remains evidence; it cannot add extra canonical container levels. Search
 * areas are leads, not physical parents. Approaches and parking lead to a
 * sector, so they live beside it under its area or region, never inside it. */
export const PARENT_KINDS:Record<ClimbingKind,readonly ClimbingKind[]>={
  REGION:[],AREA:[CONTAINER_DEFINITIONS.AREA.parent],SECTOR:[CONTAINER_DEFINITIONS.SECTOR.parent],
  SEARCH_AREA:['REGION','AREA','SECTOR','SEARCH_AREA'],PLACE:['REGION','AREA','SECTOR','PLACE'],BOULDER:['SECTOR'],
  PROBLEM:['BOULDER','CLIFF','SECTOR'],
  CLIFF:['SECTOR'],ROUTE:['BOULDER','CLIFF','SECTOR'],PITCH:['ROUTE','BOULDER','CLIFF','SECTOR'],
  CLIMBING_FACILITY:['REGION','AREA'],
  PARKING:['REGION','AREA'],APPROACH:['REGION','AREA'],PATH_SEGMENT:['REGION','AREA','SECTOR'],
};
/** Where an approach or parking of this sector belongs: the sector's nearest
 * ancestor that may hold access records, or none when the sector is unplaced. */
export function accessParentId(sectorId:string|null,record:(id:string)=>Pick<ClimbingRecord,'id'|'kind'|'parentId'>|undefined,
  kind:'APPROACH'|'PARKING'='APPROACH'):string|null{
  const seen=new Set<string>();let current=sectorId?record(sectorId):undefined;
  while(current&&!seen.has(current.id)){seen.add(current.id);
    const parent=current.parentId?record(current.parentId):undefined;
    if(parent&&PARENT_KINDS[kind].includes(parent.kind))return parent.id;current=parent;}
  return null;
}
export const SourceReferenceSchema=z.object({sourceId:RecordIdSchema,subjectId:RecordIdSchema,
  title:z.string().max(500).optional(),url:z.string().url().nullable().optional(),kind:z.string().max(100).optional(),
  edition:z.string().max(200).nullable().optional(),guide:z.string().max(500).nullable().optional()}).strict();
export const SpatialEvidenceSchema=z.object({
  point:PointSchema.nullable(),footprint:FootprintSchema.nullable(),
  horizontalUncertaintyMetres:z.number().finite().nonnegative().max(20_000_000).nullable(),
  /** SKETCH: the arrangement of a guide's sketch around a known anchor; it says which place, roughly, not where in it. */
  precision:z.enum(['PRECISE','APPROXIMATE','SKETCH','UNKNOWN']),
  evidenceIds:z.array(RecordIdSchema).max(1000),
  measurement:z.object({method:z.enum(['MANUAL','GPS','MERGIN']),observedAt:z.string().datetime({offset:true}).nullable()}).strict().optional(),
}).strict().superRefine((spatial,ctx)=>{
  if(spatial.precision==='PRECISE'&&(!spatial.point||spatial.horizontalUncertaintyMetres===null))
    ctx.addIssue({code:'custom',message:'A precise position needs a point and measured or documented uncertainty'});
});
export const EstablishmentEvidenceSchema=z.object({
  id:RecordIdSchema,origin:z.enum(['SOURCE','FIELD','DEVELOPMENT','SCANNER']),
  independent:z.boolean(),scannerDerived:z.boolean(),uncertain:z.boolean(),
  withdrawn:z.boolean(),presence:z.enum(['PRESENT','ABSENT','UNKNOWN']),
  position:PointSchema.nullable(),horizontalUncertaintyMetres:z.number().finite().nonnegative().nullable(),
  // A source-stated containing area, not a generated display outline.
  containingArea:PolygonSchema.nullable().optional(),
  // Explicit evidence that a stated area contains bouldering. A generic sector,
  // parking marker or generated display polygon cannot assert this meaning.
  boulderingPresence:z.literal('AT_LEAST_ONE').optional(),
  confidenceLevel:z.number().positive().max(1).nullable().optional(),
  citationId:RecordIdSchema,revision:RevisionSchema,
}).strict();
export type EstablishmentEvidence=z.infer<typeof EstablishmentEvidenceSchema>;
const Ids=z.array(RecordIdSchema).max(4096).refine(ids=>new Set(ids).size===ids.length,'References must be unique');
export const MediaReferenceSchema=z.object({
  id:RecordIdSchema,/** GUIDE_DRAWING (2.7.0): a guide's drawn topo, shown read-only as its original illustration until a photo topo replaces it. */
  kind:z.enum(['PHOTO','TOPO','SOURCE_MAP','GUIDE_DRAWING']),assetId:RecordIdSchema,
  revision:RevisionSchema,problemIds:Ids,
  visibility:VisibilitySchema.optional(),
  provider:z.enum(['ROCKDEV','ROCKINGEST','CATALOG']).optional(),
  versionId:RecordIdSchema.nullable().optional(),sha256:z.string().regex(/^[a-f0-9]{64}$/u).nullable().optional(),
  byteSize:z.number().int().positive().safe().nullable().optional(),mimeType:z.string().min(1).max(200).nullable().optional(),
  status:z.enum(['READY','PENDING','ARCHIVED']).optional(),attribution:z.string().max(2000).optional(),
  capturedAt:z.string().datetime({offset:true}).optional(),
  presentation:TopoPresentationSchema.optional(),
  publication:TopoPublicationV2Schema.optional(),
  imageView:z.object({id:RecordIdSchema,role:z.enum(['ORIGINAL','CLEANED','PROCESSED']),originalSha256:z.string().regex(/^[a-f0-9]{64}$/u),
    processing:z.enum(['PENDING','FAILED','READY'])}).strict().optional(),
  preparation:TopoPreparationSchema.optional(),
  /** A captioned source photograph that is displayed as supplied and carries no topo or drawing authority. */
  documentaryPhoto:z.object({sourceId:z.string().uuid(),sourceDocumentId:z.string().uuid(),
    sourceSubjectId:z.string().uuid(),evidenceId:z.string().uuid(),
    evidenceSha256:z.string().regex(/^[a-f0-9]{64}$/u),originalSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict().optional(),
  /** A guide's own map of a place (SOURCE_MAP): one PAGE image (the printed page) per map, and a FIGURE image (its
   * crop, same mapId) when the map is a figure on the page. Both come from the catalog provider. */
  source:z.object({sourceId:z.string().uuid(),sourceDocumentId:z.string().uuid(),mapId:RecordIdSchema,page:z.number().int().positive().max(100_000),
    role:z.enum(['FIGURE','PAGE']),crop:z.tuple([z.number().min(0).max(1),z.number().min(0).max(1),z.number().gt(0).max(1),z.number().gt(0).max(1)])
      .refine(([x,y,w,h])=>x+w<=1+1e-9&&y+h<=1+1e-9,'A crop stays on its page').nullable(),order:z.number().int().nonnegative().safe(),
    printedPage:z.number().int().positive().optional(),
    joins:z.array(z.object({pages:z.tuple([z.number().int().positive(),z.number().int().positive()]),evidence:z.string().trim().min(1).max(2000),reason:z.string().min(1).max(200)}).strict()).min(1).optional(),
    joinedPages:z.array(z.number().int().positive()).min(2).optional()}).strict().or(
    z.object({role:z.literal('WEB'),sourceId:z.string().uuid(),subjectId:z.string().uuid(),mapId:z.string().uuid(),
      order:z.number().int().nonnegative().safe(),purpose:z.enum(['OVERVIEW','ACCESS_DRAWING','HISTORICAL']),
      caption:z.string().min(1).max(1800),receipt:z.string().regex(/^[a-f0-9]{64}$/u),
      web:z.object({url:z.string().url().max(2000).refine(raw=>{
          if(!URL.canParse(raw))return false;const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash;
        }),gallery:z.number().int().positive().safe(),entry:z.number().int().positive().safe(),
        variant:z.enum(['original','image']),source:z.string().regex(/^[a-f0-9]{64}$/u),
        index:z.string().regex(/^[a-f0-9]{64}$/u),original:z.string().regex(/^[a-f0-9]{64}$/u),
        image:z.string().regex(/^[a-f0-9]{64}$/u)}).strict()
    }).strict()).optional(),
}).strict();

/** One record shape is used by the editor, viewer, imports and offline storage.
 * A missing measurement stays null; source evidence is retained separately. */
export {ObsoleteReasonSchema,ProducerGenerationSchema,ObsoleteSchema,type Obsolete} from './obsolete-mark.js';
export const ClimbingRecordSchema=z.object({
  id:RecordIdSchema,revision:RevisionSchema,kind:ClimbingKindSchema,
  name:z.string().trim().max(240),description:z.string().max(100_000),
  // Retained on the v1 wire for older consumers; this is a constant, never a publication setting.
  parentId:RecordIdSchema.nullable(),visibility:z.literal('PUBLIC'),stage:DevelopmentStageSchema,
  generated:z.boolean(),spatial:SpatialEvidenceSchema,
  searchArea:SearchAreaDetailsSchema.optional(),
  discoveryOrigins:z.array(DiscoveryOriginSchema).max(4096).optional(),
  parentOmission:ClimbOmissionSchema.optional(),
  container:ContainerPreparationSchema.optional(),
  approachClassification:ApproachClassificationSchema.optional(),
  grouping:z.object({membership:z.enum(['AUTOMATIC','EXPLICIT']),
    nameComponents:z.array(z.string().trim().min(1).max(240)).max(4096)}).strict().optional(),
  sources:z.array(SourceReferenceSchema).max(4096),
  characteristics:z.array(CharacteristicMutationValueSchema).max(32),
  information:RecordInformationSchema.optional(),
  media:z.array(MediaReferenceSchema),
  establishment:z.array(EstablishmentEvidenceSchema).max(4096),
  grade:z.object({system:z.string().min(1).max(100),value:z.string().min(1).max(100)}).strict().nullable(),
  /** Owner-derived values and capabilities; never accepted as editor/source claims. */
  ratings:ResolvedRatingsSchema.optional(),
  sourceResolution:z.object({unresolved:z.array(z.string()).max(100)}).strict().optional(),
  climb:ClimbDetailsSchema.optional(),
  rock:z.object({schemaVersion:z.literal(1),locationHint:ClimbDetailsSchema.shape.locationHint}).strict().optional(),
  /** Versioned roped records; raw grades remain in source contributions or human corrections. */
  roped:RopedClimbSchema.optional(),route:RouteStructureSchema.optional(),pitch:PitchStructureSchema.optional(),cliff:CliffDetailsSchema.optional(),
  gradeConversion:RouteGradeConversionSchema.optional(),
  facility:FacilityDetailsSchema.optional(),
  /** The number a guide prints beside a problem ("1", "2'"); topos show it when every drawn problem on the boulder has one. */
  printedLabel:z.string().trim().min(1).max(24).nullable().optional(),
  /** A variant of another problem on the same boulder (a stand start, another finish, an eliminate): listed under it. */
  variantOfId:RecordIdSchema.nullable().optional(),
  // Parking is many-to-many; a complete approach belongs to one sector. Both
  // are parented beside that sector (its area or region), never inside it.
  sectorIds:Ids,sectorId:RecordIdSchema.nullable(),parkingId:RecordIdSchema.nullable(),
  segmentIds:Ids,line:LineSchema.nullable(),
  /** 2.10.0 (e7 2026-11-21, Espinhaço): the rocks (BOULDER or CLIFF) an approach reaches, among its sector's rocks. A guide's
   * "Acesso Baieta" leads to rock Baieta: a climb lists the walk to its own rock first, and the owner judges the walk's end
   * against that rock when it has a position. Optional; an approach without it serves its whole sector as before. */
  rockIds:z.array(RecordIdSchema).max(32).optional(),
  pathSections:z.array(ApproachSectionSchema).min(1).max(512).optional(),
  access:AccessMetadataSchema.optional(),
  sourceAccess:SourceAccessEstimateSchema.optional(),
  /** What the guide's grade reading itself reports about this problem's grade, for review (it never changes the grade). */
  sourceGradeFindings:z.array(z.object({kind:z.enum(['overview','misread','unclear']),printed:z.string().max(2000),
    page:z.number().int().positive().max(100_000).nullable(),entryGrade:z.string().max(100).nullable()}).strict()).max(32).optional(),
  /** The producer's Valhalla comparisons of this segment's geometry, each bound to owner-issued approach evidence:
   * TRACE chunks of a source stretch, or one ROUTE between two known endpoints. Delivery rules 5 require every
   * field and a pinned graph; rows written before them decode without `mode`, `chunkId` and `traceSha256`. */
  traceComparisons:z.array(TraceComparisonSchema).max(4096).optional(),
  /** An estimated parking position. GUIDE_TRACE_START and NEARBY_ROAD are producer-stated, at APPROXIMATE precision.
   * GUIDE_SKETCH (2.6.6) is owner-issued for a parking the guide only draws, placed by calibrating that drawing and
   * delivered at SKETCH precision (user 2026-11-20); its evidence is the position's own. */
  parkingEstimate:z.object({basis:z.enum(['GUIDE_TRACE_START','NEARBY_ROAD','GUIDE_SKETCH']),evidenceIds:z.array(RecordIdSchema).min(1).max(256)}).strict().optional(),
  /** Owner-written: how far a parking is from the nearest way cars can use, on the pinned way network. */
  parkingRoad:z.object({distanceMetres:z.number().finite().nonnegative().nullable(),searchedMetres:z.number().positive(),
    /** Whether the pinned network maps any way at all within the search: without one, no distance is known. */
    covered:z.boolean(),
    /** The nearest mapped way of ANY kind, road or path (user 2026-11-19, Sintra P2: "path or road of course"); null when
     * none within the search. Written from 2.4.4 (behind CLIMBING_APPROACH_DERIVATIONS). */
    wayDistanceMetres:z.number().finite().nonnegative().nullable().optional(),
    networkReleaseId:z.string().min(1).max(240)}).strict().optional(),
  /** Owner-written: where this complete approach ends on its sector's published outline (see approach-terminal). */
  approachTerminal:ApproachTerminalSchema.optional(),
  approachPreference:z.object({preferred:z.boolean(),tier:z.number().int().positive().safe().nullable(),
    revision:RevisionSchema,
    /** Present when the owner derived it or the source stated it (approach-preference.ts); absent for a person's or legacy value. */
    basis:ApproachPreferenceBasisSchema.optional()}).strict().optional(),
  /** Owner-written: the record is OBSOLETE, still shown and clearly marked while it awaits an update from its producer
   * (user decision 2026-11-19). A RETIRED record leaves both apps; an obsolete one never does. See ObsoleteSchema. */
  obsolete:ObsoleteSchema.optional(),
  /** Owner-written (unverified readings, user decision 2026-11-20): which SHOWN values are readings the producer could not
   * verify. Absent when none. Sources and people cannot state it; see deriveVerification. */
  verification:VerificationSchema.optional(),
  /** Owner-written (human review in Rockdev, 2026-11-24). PENDING is visible in the editor only.
   * Absent means accepted, so a row written before this field is public. Sources and edits cannot set it. */
  review:z.enum(['PENDING','ACCEPTED','MARKED_PENDING']).optional(),
  /** Owner-written (approach derivations, 2026-11-19): terrain-derived metrics of the stored walk. */
  approachMetrics:ApproachMetricsSchema.optional(),
  /** Technical passages on the walk (2.8.0): rappels, via ferratas, climbs, scrambles, ladders… (approach-passages.ts). */
  approachPassages:ApproachPassagesSchema.optional(),
  /** Owner-written on an APPROACH the owner computed for a sector whose source states none (Praia da Adraga): from the
   * sector's parking to its border, never presented as the guide's walk. */
  computedApproach:z.object({method:z.literal('COMPUTED_FROM_PARKING_V1'),parkingId:RecordIdSchema,
    parkingPoint:z.tuple([z.number().finite().min(-180).max(180),z.number().finite().min(-90).max(90)]),
    outlineSha256:z.string().regex(/^[a-f0-9]{64}$/u),route:z.enum(['ROUTED','ESTIMATED_CONNECTOR'])}).strict().optional(),
  /** On a delivered SECTOR: its source states no approach (a verified NOT_STATED verdict, e.g. boulders by the parking). */
  approachNotStated:z.object({evidenceIds:z.array(RecordIdSchema).min(1).max(64)}).strict().optional(),
  presentation:z.object({mediaOrder:Ids,numberingRevision:RevisionSchema,numberingPending:z.boolean(),
    stableCode:z.string().max(240).nullable(),photoId:RecordIdSchema.nullable(),documentId:RecordIdSchema.nullable(),
  }).strict().optional(),
}).strict().superRefine((record,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  if(record.stage==='BUSTED'&&record.kind!=='SEARCH_AREA')issue('Busted belongs to search areas and opportunities, not climbing places');
  if(record.searchArea&&record.kind!=='SEARCH_AREA')issue('Search-area resolution belongs to a search area');
  // An approach or a path segment may be unnamed too (2.8.2, a2): most guides give a walk no name; readers show "Approach from <parking>".
  if(!record.name&&!isClimb(record.kind)&&!['BOULDER','CLIFF','APPROACH','PATH_SEGMENT'].includes(record.kind))issue('A container needs a name; climbs and physical rocks may be unnamed');
  if(record.rock&&!['BOULDER','CLIFF'].includes(record.kind))issue('Rock whereabouts belong to a boulder or cliff');
  if(record.climb&&!isClimb(record.kind))issue('Only a climb carries RockSuite climb details');
  if(record.container&&!['SECTOR','AREA','REGION'].includes(record.kind))issue('Container preparation belongs to a sector, area or region');
  if(record.container?.access&&record.kind!=='SECTOR')issue('Access completeness belongs to a sector');
  if(record.approachClassification&&record.kind!=='APPROACH')issue('Approach classification belongs to an approach');
  if(record.parentOmission&&(record.parentId!==null||
    record.parentOmission.element!==({SECTOR:'area',AREA:'region',BOULDER:'sector',CLIFF:'sector'} as Record<string,string>)[record.kind]))
    issue('A missing parent requires an assessment for the immediate organisational level');
  if(record.parentId===record.id)issue('A record cannot parent itself');
  if(record.facility&&record.kind!=='CLIMBING_FACILITY')issue('Gym details belong to a climbing facility');
  if(record.kind==='CLIMBING_FACILITY'&&!record.facility)issue('A climbing facility needs gym details');
  if(record.kind==='APPROACH'){
    if(!record.sectorId||record.sectorIds.length)issue('A complete approach has exactly one owning sector');
    if(record.line)issue('An approach resolves its line from ordered shared segments');
  }else if(record.sectorId||record.parkingId||record.segmentIds.length)issue('Only an approach has an owner, parking and segment references');
  if(record.kind!=='PARKING'&&record.sectorIds.length)issue('Only parking has many sector links');
  if(record.rockIds&&record.kind!=='APPROACH')issue('Only an approach names the rocks it reaches');
  if(record.rockIds&&new Set(record.rockIds).size!==record.rockIds.length)issue('An approach names each rock it reaches once');
  if(record.kind==='PATH_SEGMENT'&&!record.line)issue('A path segment needs a line');
  if(record.kind!=='PATH_SEGMENT'&&record.line)issue('Only path segments store authored lines');
  if(record.pathSections){
    if(record.kind!=='PATH_SEGMENT')issue('Only path segments retain authored sections');
    else try{
      const joined=joinApproachCoordinates(record.pathSections.map(section=>section.coordinates));
      if(JSON.stringify(joined)!==JSON.stringify(record.line?.coordinates))issue('Retained sections must reproduce the authored line');
    }catch{issue('Retained sections must form a continuous authored line');}
  }
  if(record.approachPreference&&record.kind!=='APPROACH')issue('Only a complete approach has a sector preference');
  if(record.approachMetrics&&record.kind!=='APPROACH')issue('Only an approach has derived approach metrics');
  if(record.approachNotStated&&record.kind!=='SECTOR')issue('Only a sector states that its source gives no approach');
  if(record.computedApproach&&record.kind!=='APPROACH')issue('Only an approach is computed from a parking');
  if(record.approachPassages&&record.kind!=='APPROACH')issue('Only an approach has technical passages');
  if(record.media.filter(m=>m.kind!=='SOURCE_MAP').length>4096)issue('Too many climbing media references');
  const maps=new Map<string,NonNullable<z.infer<typeof MediaReferenceSchema>['source']>[]>();
  // Where each map source sits, so a refusal names the media and its path (2.8.7: Rockingest's assemblyFailure had neither).
  const at=new Map<object,{index:number;id:string}>();
  for(const [mediaIndex,media] of record.media.entries()){
    if(media.documentaryPhoto){
      const citation=media.documentaryPhoto;
      const assetIds=new Set([media.id,media.assetId]);
      const hashes=new Set([media.sha256,citation.originalSha256]);
      const guide=media.id==='guide-photo:'+media.sha256&&citation.originalSha256===media.sha256&&
        citation.sourceDocumentId[14]==='8'&&(isClimb(record.kind)||['SECTOR','BOULDER','CLIFF'].includes(record.kind));
      if((!guide&&(!isClimb(record.kind)||media.id!==media.assetId))||media.kind!=='PHOTO'||media.provider!=='CATALOG'||media.status!=='READY'||
        !media.sha256||!media.byteSize||media.mimeType!=='image/jpeg'||!media.attribution?.trim()||
        media.problemIds.length||media.versionId||media.source||media.imageView||media.preparation||media.presentation||media.publication||
        !record.sources.some(s=>s.sourceId===citation.sourceId&&s.subjectId===citation.sourceSubjectId))
        issue('A documentary photograph is a ready, separately cited Catalog photo of its own climb or place');
      if((record.presentation?.photoId&&assetIds.has(record.presentation.photoId))||record.climb?.drawings.some(d=>assetIds.has(d.photoId)||hashes.has(d.photoSha256))||
        record.media.some((other,i)=>i!==mediaIndex&&(assetIds.has(other.id)||assetIds.has(other.assetId)||
          Boolean(other.sha256&&hashes.has(other.sha256))||Boolean(other.imageView&&hashes.has(other.imageView.originalSha256))||
          Boolean(other.preparation&&hashes.has(other.preparation.originalSha256))||
          Boolean(other.presentation&&assetIds.has(other.presentation.photoId))||
          Boolean(other.publication&&(assetIds.has(other.publication.viewId)||hashes.has(other.publication.photoSha256)||
            hashes.has(other.publication.originalSha256))))))
        issue('A documentary photograph cannot be a topo or drawing base');
    }
    // A guide's drawn topo (user, 2026-11-20): the guide's original illustration of the climbs it lists. It comes from the
    // catalog, names its source page like a source map figure, is read-only and is never a topo or drawing base.
    if(media.kind==='GUIDE_DRAWING'){
      if(!media.source||media.source.role==='WEB'||!media.problemIds.length||media.presentation||media.publication||media.imageView||media.preparation||(media.provider&&media.provider!=='CATALOG'))
        issue('A guide drawing comes from the catalog, names its source page and the climbs it shows, and is never a topo base');
      if(!['BOULDER','CLIFF','SECTOR','PROBLEM','ROUTE','PITCH'].includes(record.kind))issue('A guide drawing belongs to a rock, a sector or a climb');
      if(media.source?.role==='PAGE'&&(media.source.crop||media.source.joinedPages||media.source.joins))issue('An original page retains its full image');
      if(media.source?.role==='FIGURE'&&!media.source.crop&&!media.source.joinedPages)issue('A figure requires a crop or joined originals');
      continue;
    }
    if(media.kind!=='SOURCE_MAP'){if(media.source)issue('Only a source map or a guide drawing names a source page');continue;}
    if(!media.source||media.problemIds.length||media.presentation||(media.provider&&media.provider!=='CATALOG'))
      issue('A source map comes from the catalog, names its source page, and draws no problems');
    if(!media.source)continue;
    const source=media.source,group=maps.get(source.mapId)??[];
    group.push(source);maps.set(source.mapId,group);at.set(source,{index:mediaIndex,id:media.id});
    if(source.role==='PAGE'&&(source.crop||source.joinedPages||source.joins))issue('An original page retains its full image');
    if(source.role==='FIGURE'&&!source.crop&&!source.joinedPages)issue('A figure requires a crop or joined originals');
  }
  for(const group of maps.values()){
    if(!['REGION','AREA','SECTOR'].includes(record.kind))issue('A guide map belongs to a region, area or sector');
    const [first]=group;
    if(group.some(s=>s.role==='WEB')){
      if(group.length!==1||first?.role!=='WEB')issue('A web map has one indexed image and no page or figure');
      else{
        const m=record.media[at.get(first)!.index]!;
        if(m.provider!=='CATALOG'||m.status!=='READY'||m.id!==m.assetId||!m.byteSize||!m.attribution?.trim()||
          m.sha256!==first.web[first.web.variant]||m.mimeType!=='image/jpeg'||m.publication||m.imageView||m.preparation||
          m.versionId||!first.caption.trim())issue('Expected the exact ready catalog web map');
      }
      continue;
    }
    const pdf=group.filter(s=>s.role!=='WEB');
    const mixed=pdf.some(s=>s.order!==pdf[0]!.order||s.sourceId!==pdf[0]!.sourceId||s.sourceDocumentId!==pdf[0]!.sourceDocumentId);
    const pages=pdf.filter(s=>s.role==='PAGE').map(s=>s.page).sort((a,b)=>a-b);
    const figures=pdf.filter(s=>s.role==='FIGURE'),joined=figures[0]?.joinedPages;
    const joins=figures[0]?.joins;
    if(joins&&(!joined||joins.length!==joined.length-1||joins.some((j,i)=>j.pages[0]!==joined[i]||j.pages[1]!==joined[i+1])))
      issue('Each join must document continuity between its two original pages');
    if(!pages.length||figures.length>1||new Set(pages).size!==pages.length||
      mixed||
      (joined?JSON.stringify(joined)!==JSON.stringify(pages)||joined.some((p,i)=>i>0&&p!==joined[i-1]!+1):pages.length!==1)||
      (figures.length&&figures[0]!.page!==pages[0])){
      const where=at.get(figures[0]??group[0]!);
      ctx.addIssue({code:'custom',path:where?['media',where.index]:[],message:'A guide figure must identify every consecutive original page exactly once: '+
        `${where?.id??'?'} (map ${group[0]!.mapId}) pages [${pdf.filter(s=>s.role==='PAGE').map(s=>s.page).join(',')}]`+
        (joined?` joined [${joined.join(',')}]`:'')+(figures.length>1?` figures ${figures.length}`:'')+(figures[0]?` figure page ${figures[0].page}`:'')+
        (mixed?' mixed order or source':'')});
    }
  }
  if(record.sourceGradeFindings&&!isClimb(record.kind))issue('Only a climb has grade findings');
  if(record.parkingEstimate&&(record.kind!=='PARKING'||!record.spatial.point||
    record.spatial.precision!==(record.parkingEstimate.basis==='GUIDE_SKETCH'?'SKETCH':'APPROXIMATE')))issue('An estimated parking needs its approximate point');
  if(record.parkingRoad&&record.kind!=='PARKING')issue('Only a parking has a road distance');
  if(record.variantOfId){
    if(record.kind!=='PROBLEM')issue('Only a problem is a variant of another');
    if(record.variantOfId===record.id)issue('A problem cannot be a variant of itself');
  }
  if(record.approachTerminal){
    if(record.kind!=='APPROACH')issue('Only a complete approach has a terminal');
    else{const t=record.approachTerminal;
      if(t.extensionId&&record.segmentIds.at(-1)!==t.extensionId)issue('An approach extension is its last segment');
      const authored=record.segmentIds.length-(t.extensionId?1:0);
      if(t.cut&&t.cut.segment>=authored)issue('An approach cut names one of its authored segments');
      if(t.start&&t.start.segment>=authored)issue('An approach start names one of its authored segments');
      if(t.adoptedJoins?.some(join=>join.nextSegment<=join.segment||join.nextSegment>=authored))issue('An adopted join connects ordered authored segments');}
  }
  if(record.sourceAccess&&record.kind!=='APPROACH')issue('Source access estimates belong to approaches');
  if(record.access&&!['SECTOR','PARKING','APPROACH','PATH_SEGMENT'].includes(record.kind))issue('Access metadata belongs to access records and sector preferences');
  if(!isClimb(record.kind)&&record.grade)issue('Only a climb has a climbing grade');
  if(record.roped&&!isRopedClimb(record.kind))issue('Roped metadata belongs to a route or pitch');
  if(record.route&&record.kind!=='ROUTE'||record.pitch&&record.kind!=='PITCH'||record.cliff&&record.kind!=='CLIFF')issue('Climbing structure must match its record kind');
  if(record.gradeConversion&&!isRopedClimb(record.kind))issue('Only a roped climb has a French conversion');
  if(record.grouping&&!['REGION','AREA','SECTOR','BOULDER','CLIFF'].includes(record.kind))issue('Only grouped climbing places carry grouping metadata');
  if(record.grouping?.nameComponents.length&&!['REGION','AREA','SECTOR'].includes(record.kind))issue('Only containers retain combined names');
  if(new Set(record.characteristics.map(c=>c.key)).size!==record.characteristics.length)issue('Characteristic keys must be unique');
  for(const violation of recordInformationIssues(record.kind,record.information))issue(violation);
  for(const media of record.media)if(media.presentation?.routes.some(route=>!media.problemIds.includes(route.problemId)))
    issue('Topo routes must be included in the media problem references');
  for(const media of record.media)if(media.publication&&(media.kind!=='TOPO'||media.sha256!==media.publication.imageSha256||
    media.versionId!==media.publication.revisionId||media.publication.routes.some(route=>!media.problemIds.includes(route.climbId))))
    issue('A topo image and its typed publication must be committed together');
});
export type ClimbingRecord=z.infer<typeof ClimbingRecordSchema>;
export type RecordFields=Omit<ClimbingRecord,'id'|'revision'>;
/** A display label is not a source name or permanent identity. */
export function climbingRecordName(record:Pick<ClimbingRecord,'name'|'printedLabel'>&Partial<Pick<ClimbingRecord,'kind'>>):string{
  const label=record.kind==='BOULDER'?'Unnamed boulder':record.kind==='CLIFF'?'Unnamed cliff':'Unnamed climb';
  return record.name||(record.printedLabel?`${label} · ${record.printedLabel}`:label);
}
export const RecordFieldsSchema=ClimbingRecordSchema.innerType().omit({id:true,revision:true});
export const EditableRecordFieldsSchema=RecordFieldsSchema.omit({visibility:true,ratings:true,sourceResolution:true,obsolete:true,verification:true,review:true});
export const RecordPatchSchema=EditableRecordFieldsSchema.partial().strict().refine(patch=>Object.keys(patch).length>0,'An edit must change a field');
export type RecordPatch=z.infer<typeof RecordPatchSchema>;

/** Check references against the complete transaction, before committing any part. */
export function assertClimbingGraph(records:readonly ClimbingRecord[]):void{
  const byId=new Map(records.map(record=>[record.id,record]));
  if(byId.size!==records.length)throw Error('Duplicate record identity');
  // The message names who holds the reference and what it expected, so a refused delivery can be traced.
  const requireKind=(id:string,kinds:readonly ClimbingKind[],from:ClimbingRecord,field:string)=>{
    const found=byId.get(id);if(!found||!kinds.includes(found.kind))throw Error('Missing or invalid climbing relationship: '+id+
      ` (${from.kind} ${from.id} ${field} needs ${kinds.join(' or ')}, found ${found?found.kind:'nothing'})`);
    return found;
  };
  for(const record of records){
    ClimbingRecordSchema.parse(record);
    if(record.kind==='REGION'&&record.parentId)throw Error('A region must be top-level');
    if(record.kind==='AREA'||record.kind==='SECTOR'){
      if(!record.parentId&&!record.parentOmission)throw Error('An unknown container parent requires an explicit omission');
      if(record.parentId)requireKind(record.parentId,PARENT_KINDS[record.kind],record,'parentId');
    }
    if(record.kind==='BOULDER'||record.kind==='CLIFF'){
      if(!record.parentId&&!record.parentOmission)throw Error('An unknown rock sector requires an explicit omission');
      let ancestor=record.parentId?requireKind(record.parentId,['SECTOR'],record,'parentId'):undefined;
      const seen=new Set([record.id]);let area=false,region=false;
      while(ancestor){
        if(seen.has(ancestor.id))throw Error('Climbing hierarchy cycle');seen.add(ancestor.id);
        if(ancestor.kind==='AREA')area=true;
        if(ancestor.kind==='REGION'){if(!area)throw Error('A boulder sector must belong to an area before its region');region=true;}
        if(!ancestor.parentId){if(ancestor.parentOmission)break;else if(ancestor.kind!=='REGION')throw Error('Unexplained missing ancestor');break;}
        ancestor=requireKind(ancestor.parentId,PARENT_KINDS[ancestor.kind],ancestor,'parentId');
      }
      if((!area||!region)&&!record.parentOmission&&!ancestor?.parentOmission)throw Error('A rock needs its known ancestry or explicit omissions');
    }
    if(record.stage==='ARCHIVED'){
      for(const id of [record.parentId,record.sectorId,record.parkingId,...record.sectorIds,...record.segmentIds,...record.route?.pitchIds??[],...characteristicReferences(record),...(record.route?routePathReferences(record.route):[]),...record.media.flatMap(m=>m.problemIds)])
        if(id&&!byId.has(id))throw Error('Missing historical climbing relationship: '+id);
      continue;
    }
    if(isRopedClimb(record.kind)&&!record.climb){
      if(!record.parentId)throw Error('Every roped climb needs its physical parent');
      requireKind(record.parentId,PARENT_KINDS[record.kind],record,'parentId');
    }
    if(record.route){
      for(const id of record.route.pitchIds){
        const pitch=requireKind(id,['PITCH'],record,'route.pitchIds');
        const routeId=pitch.climb?.routeId??pitch.parentId;
        const owner=routeId?requireKind(routeId,['ROUTE'],pitch,'routeId'):undefined;
        if(!owner||owner.parentId!==record.parentId)throw Error('Shared pitches belong to routes on the same cliff or sector');
        if(pitch.stage==='ARCHIVED')throw Error('An active route cannot retain an archived pitch');
      }
      if(record.route.variantStatus&&!record.route.variantOfId)throw Error('A variant status requires a base route');
      if(record.route.variantOfId){const main=requireKind(record.route.variantOfId,['ROUTE'],record,'route.variantOfId');
        if((record.route.variantStatus&&main.stage==='ARCHIVED')||main.id===record.id||main.parentId!==record.parentId||main.route?.variantOfId)
          throw Error('A route variant names a main route on the same cliff or sector');}
      for(const id of routePathReferences(record.route))requireKind(id,['PATH_SEGMENT'],record,'route access');
    }
    if(record.pitch){
      const routeId=record.climb?.routeId??record.parentId;
      const owner=routeId?byId.get(routeId):undefined;
      for(const id of [record.pitch.startBelayId,record.pitch.endBelayId])
        if(id&&!owner?.route?.belays.some(b=>b.id===id))throw Error('A pitch references a belay on its owning route');
    }
    for(const item of [...record.information?.history??[],...record.information?.equipment??[]])if(item.belayId){
      const route=record.kind==='ROUTE'?record:byId.get(record.climb?.routeId??record.parentId??'');
      if(!route?.route?.belays.some(belay=>belay.id===item.belayId))throw Error('An equipment or history entry references a belay on its owning route');
    }
    for(const characteristic of record.characteristics)if(characteristic.key==='START_POSITION'||characteristic.key==='FINISH_RULE')
      for(const observation of characteristic.value.observations)if(observation.relatedClimbId){
        const related=requireKind(observation.relatedClimbId,['PROBLEM'],record,characteristic.key);
        const rock=record.climb?.rockId??record.parentId,relatedRock=related.climb?.rockId??related.parentId;
        if(related.id===record.id||!rock||!['BOULDER','CLIFF'].includes(byId.get(rock)?.kind??'')||rock!==relatedRock)throw Error('A related start or finish names another problem on the same rock');
      }
    if(record.variantOfId){
      const main=requireKind(record.variantOfId,['PROBLEM'],record,'variantOfId');
      if(main.stage!=='ARCHIVED'){
        if(main.parentId!==record.parentId)throw Error('A variant is on the same boulder as its problem: '+record.id);
        if(main.variantOfId)throw Error('A variant belongs to a main problem, not to another variant: '+record.id);
      }
    }
    if(record.parentId){
      if((record.kind==='APPROACH'||record.kind==='PARKING')&&byId.get(record.parentId)?.kind==='SECTOR')
        throw Error('Approaches and parking belong beside their sector, under its area or region: '+record.id);
      requireKind(record.parentId,PARENT_KINDS[record.kind],record,'parentId');
      const visited=new Set([record.id]);let parent:string|null=record.parentId;
      while(parent){if(visited.has(parent))throw Error('Climbing hierarchy cycle');visited.add(parent);parent=byId.get(parent)?.parentId??null;}
    }
    if(record.climb){
      const c=record.climb;
      const hiddenByAncestor=[c.sectorId,c.areaId,c.regionId,c.rockId].some(id=>id&&byId.get(id)?.stage==='ARCHIVED');
      for(const id of [c.routeId])if(!hiddenByAncestor&&id&&byId.get(id)?.stage==='ARCHIVED')
        throw Error('An active climb requires active context');
      if(c.ownership==='ROCK'? !c.rockId||record.parentId!==c.rockId : record.parentId!==c.sectorId)
        throw Error('A climb must retain its declared physical ownership');
      if(c.sectorId&&requireKind(c.sectorId,['SECTOR'],record,'climb.sectorId').parentId!==c.areaId)throw Error('Climb sector and area disagree');
      if(c.areaId&&requireKind(c.areaId,['AREA'],record,'climb.areaId').parentId!==c.regionId)throw Error('Climb area and region disagree');
      if(c.regionId)requireKind(c.regionId,['REGION'],record,'climb.regionId');
      if(c.rockId&&requireKind(c.rockId,['BOULDER','CLIFF'],record,'climb.rockId').parentId!==c.sectorId)throw Error('Climb and rock sectors disagree');
      if(c.routeId){const route=requireKind(c.routeId,['ROUTE'],record,'climb.routeId');
        if(record.kind!=='PITCH'||route.climb&&route.climb.sectorId!==c.sectorId)throw Error('Invalid owning route');}
      if(!c.sectorId&&(c.areaId||c.regionId)||!c.areaId&&c.regionId)throw Error('Climb ancestry must be connected');
    }
    for(const id of record.sectorIds)requireKind(id,['SECTOR'],record,'sectorIds');
    if(record.sectorId)requireKind(record.sectorId,['SECTOR'],record,'sectorId');
    if(record.parkingId)requireKind(record.parkingId,['PARKING'],record,'parkingId');
    for(const id of record.segmentIds)requireKind(id,['PATH_SEGMENT'],record,'segmentIds');
    for(const media of record.media)if(media.presentation?.schemaVersion===2)for(const route of media.presentation.routes)
      requireKind(route.climb.id,[route.climb.kind],record,'typed topo');
    for(const media of record.media)for(const id of media.problemIds)requireKind(id,['PROBLEM','ROUTE','PITCH'],record,'media');
    // 2.10.0: the rocks an approach reaches are rocks of its own sector (a rock since archived or merged away is history).
    if(record.kind==='APPROACH')for(const id of record.rockIds??[]){
      const rock=requireKind(id,['BOULDER','CLIFF'],record,'rockIds');
      if(rock.stage!=='ARCHIVED'&&rock.parentId!==record.sectorId)throw Error('An approach reaches only the rocks of its own sector: '+id);
    }
    if(record.kind==='APPROACH'){
      // The walk as drawn (2.4.6): the same geometry the terminal planner cuts and the presentation draws.
      const lines=record.segmentIds.map(id=>{
        const segment=byId.get(id)!,line=segmentWalk(segment)??segment.line!.coordinates;
        if(!reversedLeg(record,id))return line;
        if(segment.pathSections||!segment.spatial.evidenceIds.includes('direction:BOTH'))throw Error('Invalid reversed segment');
        return line.slice().reverse();
      });
      if(!continuousTerminalLine(lines,record.approachTerminal))throw Error('Approach segments must form a continuous ordered path');
    }
  }
}

export function canReadRecord(record:ClimbingRecord,_visibilities:readonly Visibility[]):boolean{
  return record.stage!=='ARCHIVED';
}
