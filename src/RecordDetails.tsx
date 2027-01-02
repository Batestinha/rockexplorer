import { Alert, Button, Space, Tag } from "@topomare/ui";
import {locationHintOrigin} from './climbing/climb-details.js';
import {ApproachDirections} from './ApproachDirections.js';
import {separateDescription} from './climbing/access-text.js';
import {parkingStartBlocked} from './climbing/walk-state.js';
import {RecordDescription} from './RecordDescription.js';
import type {ReactNode} from 'react';

import type {RecordViewV2} from './climbing/record-view.js';
import type {ClimbingRecord} from './climbing/model.js';
import {RatingDetails} from './RatingDetails.js';
/** A climb's quality is shown once, in its ratings (RatingDetails: community result, or the source's stars with "scale
 * unknown"); its QUALITY characteristic is not repeated in the facts below (e7 for the user, 2026-11-22: Diedrito showed
 * "Qualidade 5 · escala desconhecida" and "Qualidade ★★★★★" for one source value). */
export function withoutRatedQuality(characteristics:unknown):unknown{
  return Array.isArray(characteristics)?characteristics.filter(value=>!(value&&typeof value==='object'&&(value as {key?:unknown}).key==='QUALITY')):characteristics;
}
import {RopedDetails} from './RopedDetails.js';
import {AscentHistory,CLIMBING_CHARACTERISTICS,ClimbingInformation,parseCharacteristicValues} from './ClimbingInformation.js';
import {ClimbDeliveryDetails} from './ClimbDeliveryDetails.js';
import {recordUnlocatedLocally} from './climbing/unlocated.js';
import {approachesForRock} from './climbing/approach-rocks.js';
import {PublishedTopos,topoMediaWithoutPendingLines} from './PublishedTopos.js';
import {ClimbLinePending} from './ClimbLineStatus.js';
import {SourceAssessmentStatus} from './SourceAssessmentStatus.js';
import {sourceAssessmentPending} from './climbing/source-assessment-presentation.js';
import {climbPendingLines,climbLinePendingReason} from './climbing/line-presentation.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {GradeChip,PlaceBreadcrumb,PlaceChildList,PlaceSections,ProblemDetails} from './PlacePresentation.js';
import {ClimbRowFacts} from './ClimbRowFacts.js';
import {GuideDrawings,guideDrawingViews} from './GuideDrawings.js';
import {ApproachPassageBadges,ApproachPassageList} from './ApproachPassages.js';
import {SourceMaps,sourceMapViews} from './SourceMaps.js';
import {FacilityDetails} from './FacilityDetails.js';
import {isClimb} from './climbing/roped-model.js';
import {climbingRecordName} from './climbing/model.js';
import {lifecyclePresentation,placeKindPresentation} from './map/presentation-registry.js';
import {DiscoveryProvenance} from './DiscoveryProvenance.js';
import {IngestionDetails} from './IngestionDetails.js';
import {AccessCard,ApproachWalkSummary} from './AccessPresentation.js';
import {approachDisplayCharacteristics} from './climbing/approach-display.js';
import {shownPreferred} from './climbing/access-presentation.js';
import {ObsoleteNotice,ObsoleteTag} from './ObsoleteNotice.js';
import {MarkedCharacteristicTags,UnverifiedNotes,UnverifiedSummary,UnverifiedTag} from './UnverifiedPresentation.js';
import {fieldVerification} from './climbing/unverified.js';
import {recordDisplayName} from './climbing/approach-name.js';
import {normalizeRecordSection,recordChildClimbs,recordChildPlaces,recordHasDetails,recordSections,recordTopos,type RecordSection} from './climbing/record-sections.js';
const HINT_ORIGIN_KIND:Record<string,string>={BOULDER:'Boulder',CLIFF:'Cliff',SECTOR:'Sector',AREA:'Area',REGION:'Region'};

function recordKindLabel(kind:ClimbingRecord['kind']){
  if(kind in placeKindPresentation)return placeKindPresentation[kind as keyof typeof placeKindPresentation].label;
  return ({PROBLEM:'Problem',ROUTE:'Route',PITCH:'Pitch',PARKING:'Parking',APPROACH:'Approach',PATH_SEGMENT:'Path segment'} as Partial<Record<ClimbingRecord['kind'],string>>)[kind]??kind;
}
/** Application content for a section (RockDB's community block, Rockdev's editors). A section with content is shown even
 * when the shared record has nothing for it. */
export type RecordSectionContent=Partial<Record<RecordSection,ReactNode>>;
const filledSections=(content:RecordSectionContent|undefined)=>Object.entries(content??{}).flatMap(([key,node])=>node?[key as RecordSection]:[]);

/** A climb's quality beside its grade, as stars out of three. */
function QualityChip({view}:{view:RecordViewV2}){
  const {t}=useExplorerLanguage(),value=view.record.ratings?.quality.value;
  if(value===null||value===undefined)return null;
  const stars=Math.max(0,Math.min(3,Math.round(value))),shown=Number(value.toFixed(1));
  return <span className="rockexplorer-chip rockexplorer-quality-chip" title={t('Quality')} aria-label={t('Quality {value} of 3 stars',{value:shown})}>
    {'★'.repeat(stars)+'☆'.repeat(3-stars)}</span>;
}
/** How many climbs a place holds, in its header. */
function ClimbCounts({view}:{view:RecordViewV2}){
  const {t}=useExplorerLanguage(),c=view.counts;
  if(isClimb(view.record.kind)||!c.climbs)return null;
  return <small className="rockexplorer-record-counts">{[c.problems?t('{count} problems',{count:c.problems}):null,c.routes?t('{count} routes',{count:c.routes}):null,
    c.pitches?t('{count} pitches',{count:c.pitches}):null].filter(Boolean).join(' · ')}</small>;
}

/** The panel heading below the title: what the record is, where it is, who supplied it, the application's actions for it
 * and the record's own sections. `section` may be any requested key; the record shows the nearest one it has. */
export function RecordNavigation({view,section,onSection,onSelect,actions,content}:{view:RecordViewV2;section?:string|undefined;
  onSection:(section:RecordSection)=>void;onSelect:(id:string)=>void;
  /** The application's actions for this record (RockDB: download; Rockdev: manage, sync, open in RockDB). */
  actions?:ReactNode;content?:RecordSectionContent|undefined}){
  const {t}=useExplorerLanguage(),record=view.record,options={filled:filledSections(content)};
  const items=recordSections(view,options),active=normalizeRecordSection(section,view,options);
  const assessments=sourceAssessmentPending(record,view.ancestors);
  const placement=fieldVerification(record,'climb','rockId');
  const validPlacement=record.climb?.rockId&&record.climb.rockId===record.parentId;
  const currentName=fieldVerification(record,'name')??(record.name?undefined:fieldVerification(record,'printedLabel'));
  const ancestors=view.ancestors.filter(a=>!placement||validPlacement||a.kind!=='CLIFF').map(a=>{
    const ancestor=a as typeof a&Pick<ClimbingRecord,'verification'>;
    return {placeId:a.id,name:a.name,unverified:fieldVerification(ancestor,'name')??fieldVerification(ancestor,'printedLabel'),
      placement:placement&&a.kind==='CLIFF'&&a.id===record.climb?.rockId?placement:undefined};
  });
  return <><Space className="rockexplorer-record-summary" wrap><Tag>{t(recordKindLabel(record.kind))}</Tag>
    {record.kind!=='CLIMBING_FACILITY'&&record.kind!=='SEARCH_AREA'?<Tag>{t(lifecyclePresentation[record.stage].label)}</Tag>:null}
    {/* 2.9.0: nothing places it on the map (the owner's `located`, else what this record tells). */}
    {!assessments.some(p=>p.element==='location')&&(view.located===undefined?recordUnlocatedLocally(record):!view.located)?<Tag className="rockexplorer-unlocated-tag">{t('Unlocated')}</Tag>:null}
    {record.grade?<GradeChip grade={record.grade.value}/>:null}<UnverifiedTag entry={fieldVerification(record,'grade')} subject={t('Grade')}/>
    <QualityChip view={view}/><UnverifiedTag entry={fieldVerification(record,'characteristics','QUALITY')} subject={t('Quality')}/>
    <UnverifiedTag entry={currentName} subject={t('Name')}/><ObsoleteTag record={record}/>
    {String(record.review)==='MARKED_PENDING'?<Tag>{t('Awaiting human review')}</Tag>:null}
    <SourceAssessmentStatus items={assessments}/>
    <ClimbCounts view={view}/>
    </Space><PlaceBreadcrumb ancestors={ancestors} current={recordDisplayName(view,t)} currentVerification={currentName} onSelect={onSelect}/>
    <div role="group" aria-label="Sources">{view.credits.map(credit=><Tag key={credit.label+':'+(credit.url??'')}>{credit.url?
      <a href={credit.url} target="_blank" rel="noreferrer">{t(credit.label)}</a>:t(credit.label)}</Tag>)}</div>
    {actions?<div className="rockexplorer-record-actions">{actions}</div>:null}
    <PlaceSections kind={record.kind} items={items.map(item=>({key:item.key,label:t(item.label)}))} active={active} onChange={key=>onSection(key as RecordSection)}/></>;
}

/** Whether a climb appears on one of these topos. */
function onTopo(media:Readonly<RecordViewV2['media']>,id:string){
  return media.some(m=>m.problemIds.includes(id)||m.publication?.expectedClimbIds.includes(id)||m.presentation?.routes.some(route=>route.problemId===id));
}

const held=(record:ClimbingRecord)=>record.information?.accessRules?.some(rule=>
  rule.kind==='CLOSURE'||rule.id==='rockingest:withheld')||
  (record.kind==='PARKING'&&parkingStartBlocked(record.spatial.evidenceIds))||
  record.spatial.evidenceIds.some(tag=>tag==='access:CLOSED'||tag==='access:WITHHELD');

function Description({record,reference}:{record:ClimbingRecord;reference:boolean}){
  const {t}=useExplorerLanguage();
  if(!record.description)return null;
  const mark=<UnverifiedTag entry={fieldVerification(record,'description')} subject={t('Description')}/>;
  if(!reference)return <><RecordDescription text={record.description}/>{mark}</>;
  const separate=record.kind==='PARKING'&&held(record)?'':separateDescription(record.description);
  return <>
    {separate?<><RecordDescription text={separate}/>{mark}</>:null}
    <details key={record.id}><summary>{t('Guide text · Reference only · Do not use for navigation')}</summary>
      <p style={{whiteSpace:'pre-wrap'}}>{record.description}</p>{mark}
    </details>
  </>;
}

export function RecordDetails({view,section,imageUrl,onSelect,onRoute,onHighlight,actions,content}:{view:RecordViewV2;section?:string|undefined;
  imageUrl:(media:ClimbingRecord['media'][number])=>string|undefined;
  onSelect?:((id:string)=>void)|undefined;onRoute?:((coordinate:[number,number])=>void)|undefined;
  /** A child place under the pointer or focus in the places section (the map highlights it). */
  onHighlight?:((place:{placeId:string;name:string;kind:string}|undefined)=>void)|undefined;
  /** Shown after the section's own content, in every section. Prefer `content`. */
  actions?:ReactNode;
  /** Application content per section; it also keeps that section shown. */
  content?:RecordSectionContent|undefined}){
  const {t}=useExplorerLanguage(),r=view.record,options={filled:filledSections(content)};
  const active=normalizeRecordSection(section,view,options),shownKeys=new Set(recordSections(view,options).map(s=>s.key));
  // Standalone v2 breadcrumbs provide names, not the parents' rules.
  // Never infer that an unverified path or parking destination is open.
  const linked=view.ancestors.some(p=>p.kind==='AREA'||p.kind==='SECTOR')||
    !!r.climb?.sectorId||!!r.sectorId||!!r.sectorIds.length;
  const reference=held(r)||linked&&(isClimb(r.kind)||
    ['SECTOR','BOULDER','CLIFF','APPROACH','PATH_SEGMENT','PARKING'].includes(r.kind));
  const item={id:r.id,kind:r.kind,name:r.name,details:{roped:r.roped,route:r.route,pitch:r.pitch,cliff:r.cliff,gradeConversion:r.gradeConversion,verification:r.verification}};
  const climb=isClimb(r.kind),rock=r.kind==='BOULDER'||r.kind==='CLIFF',selfPending=climbLinePendingReason(r.climb);
  const assessments=sourceAssessmentPending(r,view.ancestors);
  const childAssessment=(c:RecordViewV2['children'][number])=>sourceAssessmentPending(c,[r,...view.ancestors]);
  const childClimbs=recordChildClimbs(view),childPending=new Map(childClimbs.flatMap(child=>{
    const lines=climbPendingLines(child);
    return lines.length?[[child.id,lines] as const]:[];
  }));
  const ownLines=climbPendingLines(r.climb);
  const topos=topoMediaWithoutPendingLines(recordTopos(view),childPending,ownLines);
  // A route's length, protection and pitches stand with its topo; without one, in Details. A cliff's facts are details.
  const ropedFactsInTopo=climb&&shownKeys.has('climbing');
  const roped=<RopedDetails item={item} related={view.children.map(c=>({id:c.id,kind:c.kind,name:c.name,details:{roped:c.roped,gradeValue:c.grade,verification:c.verification}}))} {...(onSelect?{onSelect}:{})} section="climbing"/>;
  const climbFacts=<>{reference?<Description record={r} reference/>:r.description?<><RecordDescription className="rockexplorer-record-description" text={r.description}/>
      <UnverifiedTag entry={fieldVerification(r,'description')} subject={t('Description')}/></>:null}
    {(()=>{const values=parseCharacteristicValues(r.characteristics).filter(v=>CLIMBING_CHARACTERISTICS.includes(v.key));
      return values.length?<MarkedCharacteristicTags values={values} verification={r.verification}/>:null;})()}</>;
  const loose=rock?childClimbs.filter(c=>!onTopo(topos,c.id)):[];
  // Guide drawings (2.7.0): shown for the climbs no photo topo covers; a published photo topo supersedes them per climb.
  const photoTopos=topos.filter(m=>m.kind!=='GUIDE_DRAWING');
  const drawings=guideDrawingViews([...topos],new Set(photoTopos.flatMap(m=>[...m.problemIds,...(m.publication?.expectedClimbIds??[]),...(m.presentation?.routes.map(route=>route.problemId)??[])])));
  // One row per climb wherever climbs are listed (user, 2026-11-20): name, grade, description, characteristic tags and, for a
  // roped climb, its facts at a glance (protection, length, bolts, rope, gear, equipment condition). Marks stay beside them.
  const climbing=(values:unknown)=>parseCharacteristicValues(values).filter(v=>CLIMBING_CHARACTERISTICS.includes(v.key));
  const row=(c:RecordViewV2['children'][number])=>{const characteristics=climbing(c.characteristics);
    return {id:c.id,name:c.name,grade:c.grade,protectionStyle:c.kind==='PROBLEM'?undefined:c.roped?.protectionStyle??'UNKNOWN',...(c.printedLabel?{label:c.printedLabel}:{}),
      onOpen:onSelect?()=>onSelect(c.id):undefined,...(!reference&&c.description?{description:c.description}:{}),...(characteristics.length?{characteristics}:{}),
      ...(c.kind==='PROBLEM'?{}:{facts:<ClimbRowFacts roped={c.roped} equipment={c.equipment} pitchCount={c.pitchCount} verification={c.verification}/>}),
      verification:c.verification,linePendingReason:climbLinePendingReason(c),sourceAssessments:childAssessment(c),pendingLines:childPending.get(c.id)};};
  // A climb's own topo lists the climb first, with what it is (its full route facts follow the topo); then its pitches.
  const selfCharacteristics=climbing(r.characteristics);
  const selfRow={id:r.id,name:climbingRecordName(r),grade:r.grade?.value??null,protectionStyle:r.kind==='PROBLEM'?undefined:r.roped?.protectionStyle??'UNKNOWN',
    ...(r.printedLabel?{label:r.printedLabel}:{}),
    ...(!reference&&r.description?{description:r.description}:{}),...(selfCharacteristics.length?{characteristics:selfCharacteristics}:{}),
    verification:r.verification,linePendingReason:selfPending,sourceAssessments:assessments,pendingLines:ownLines};
  const placement=fieldVerification(r,'climb','rockId');
  const cliff=placement&&r.parentId===r.climb?.rockId?view.ancestors.find(a=>a.kind==='CLIFF'&&a.id===r.parentId):undefined;
  return <section className="rockexplorer-record-details" data-record-id={r.id} data-section={active} data-obsolete={r.obsolete?'true':undefined}>
    <ObsoleteNotice record={r}/><UnverifiedSummary record={r}/>
    {active==='climbing'?<>
      {r.climb?<ClimbDeliveryDetails name={r.name} nameKnown={Boolean(r.name)} details={r.climb} media={topos} verification={r.verification}
        locationKnown={Boolean(r.spatial.point&&['PRECISE','APPROXIMATE'].includes(r.spatial.precision))}
        lineKnown={view.media.some(m=>m.publication?.expectedClimbIds.includes(r.id))}
        imageUrl={photo=>{const m=view.media.find(m=>m.id===photo.id&&m.sha256===photo.sha256);return m?imageUrl(m):undefined;}}/>:
        photoTopos.length?<PublishedTopos name={r.name} nameVerification={fieldVerification(r,'name')} media={photoTopos} imageUrl={imageUrl} onClimb={onSelect}
          problems={[...(climb?[selfRow]:[]),...childClimbs.map(row)]}/>:null}
      <GuideDrawings views={drawings} imageUrl={imageUrl} problems={[...(climb?[selfRow]:[]),...childClimbs.map(row)]} sources={r.sources} onClimb={onSelect}/>
      {/* An imported climb's topo comes with its delivery; its description and tags follow it. */}
      {climb&&r.climb?climbFacts:climb&&reference?<Description record={r} reference/>:null}
      {climb&&ropedFactsInTopo?roped:null}
      {loose.length?<section className="rockexplorer-record-children" aria-label={t(topos.length?'Not on a topo yet':'Climbs')}>
        {topos.length?<h5>{t('Not on a topo yet')}</h5>:null}
        {loose.map(child=><ProblemDetails key={child.id} {...row(child)}/>)}
      </section>:null}
    </>:null}
    {active==='access'?<><SourceAssessmentStatus items={assessments.filter(p=>p.element==='container_maps')} expanded/>{!reference&&view.walks?.[r.id]?<ApproachDirections walk={view.walks[r.id]!}/>:null}<SourceMaps maps={sourceMapViews(r.media,imageUrl)}/>
      {approachesForRock(view.access,r.climb?.rockId??(r.kind==='BOULDER'||r.kind==='CLIFF'?r.id:null)).map(access=>{const shown=approachDisplayCharacteristics(access);
        const parking=access.kind==='APPROACH'&&access.parkingId?view.access.find(p=>p.id===access.parkingId):undefined;
        const restricted=reference||held(access)||!!(parking&&held(parking));
        return <AccessCard key={access.id} name={access.name} kind={access.kind==='PARKING'?'parking':'approach'}
        parkingName={restricted?undefined:parking?.name}
        rocks={access.kind==='APPROACH'&&access.rockIds?.length?access.rockIds.flatMap(id=>{const rock=[...view.ancestors,...view.children,r].find(x=>x.id===id&&(x.kind==='BOULDER'||x.kind==='CLIFF'));return rock?.name?[rock.name]:[];}):undefined}
        id={`access-${access.kind.toLowerCase()}-${access.id}`}
        {...(!restricted&&onRoute&&access.kind==='PARKING'&&access.spatial.point?{onRoute:()=>onRoute(access.spatial.point!.coordinates)}:{})}
        obsolete={access.obsolete} sources={access.sources} preferred={!restricted&&access.kind==='APPROACH'&&shownPreferred(access)}
        border={access.kind!=='APPROACH'?undefined:access.approachTerminal?.outcome==='UNREACHED'?{outcome:'UNREACHED',gapMetres:access.approachTerminal.gapMetres}:
          access.approachTerminal?.outcome==='STARTS_INSIDE'?{outcome:'STARTS_INSIDE'}:undefined}
        {...(onSelect?{onOpen:()=>onSelect(access.id)}:{})}>
        <UnverifiedTag entry={fieldVerification(access,'name')} subject={t('Name')}/>
        <ApproachPassageBadges passages={access.approachPassages??[]}/>
        {restricted?<p>{t('Reference only · Do not use for navigation')}</p>:null}
        {access.description?<Description record={access} reference={restricted}/>:
          shown.characteristics.length||shown.walk?null:<p>{t('Not recorded')}</p>}
        {!restricted&&view.walks?.[access.id]?<ApproachDirections walk={view.walks[access.id]!}/>:null}
        {access.parkingEstimate?<Tag>{t('Estimated parking')}</Tag>:null}
        {!restricted&&<ApproachWalkSummary walk={shown.walk}/>}
        <ApproachPassageList passages={access.approachPassages??[]}/>
        <ClimbingInformation referenceOnly={restricted} kind={access.kind} characteristics={restricted?[]:shown.characteristics} computed={shown.computed} information={access.information} section="access" verification={access.verification}/>
      </AccessCard>;})}
      {(()=>{const shown=approachDisplayCharacteristics(r);return <ClimbingInformation referenceOnly={reference} kind={r.kind} characteristics={shown.characteristics} computed={shown.computed}
        information={r.information} section="approach" verification={r.verification}/>;})()}</>:null}
    {active==='places'?<PlaceChildList children={[...recordChildPlaces(view),...(r.kind==='SECTOR'?childClimbs:[])].map(c=>({placeId:c.id,name:c.name,kind:c.kind,
      grade:c.grade,sourceAssessments:childAssessment(c),...(c.located!==undefined?{located:c.located}:{}),...(c.verification?{verification:c.verification}:{})}))} onSelect={id=>onSelect?.(id)} onHighlight={place=>onHighlight?.(place)}/>:null}
    {active==='details'?(()=>{const shown=approachDisplayCharacteristics(r);return <>
      <ClimbLinePending reason={selfPending} expanded/><SourceAssessmentStatus items={assessments} expanded/>
      {placement&&cliff?<p><strong>{t('Physical cliff placement')}</strong> · {cliff.name} <UnverifiedTag entry={placement}/></p>:null}
      {/* 2.9.0: where the source says it is, first, when nothing places it more exactly. */}
      {r.climb?.locationHint?<p className="rockexplorer-location-hint"><strong>{t('Source whereabouts')}{(()=>{
        // 2.11.0: an ancestor's whereabouts is attributed to it, never read as the guide's words about this climb.
        const from=locationHintOrigin(view.ancestors,r.climb.locationHint);
        return from?` (${t(HINT_ORIGIN_KIND[from.kind]??from.kind).toLocaleLowerCase()} ${from.name})`:'';})()}</strong>: {r.climb.locationHint.description} <UnverifiedTag entry={fieldVerification(r,'climb','locationHint')}/></p>:null}
      {climb?<RatingDetails ratings={r.ratings} verification={r.verification}/>:null}
      {/* A climb's description and tags stand with its topo when it has one. */}
      {climb?shownKeys.has('climbing')?null:climbFacts:<Description record={r} reference={reference}/>}
      {!recordHasDetails(view)&&!content?.details?<p>{t('Not recorded')}</p>:null}
      {r.kind==='PARKING'?<>{r.parkingEstimate?<Tag>{t('Estimated parking')}</Tag>:null}
        {held(r)?<p>{t('Reference only · Do not use for navigation')}</p>:null}
        {!reference&&onRoute&&r.spatial.point?<Button onClick={()=>onRoute(r.spatial.point!.coordinates)}>{t('Route to here')}</Button>:null}</>:null}
      {r.kind==='APPROACH'?<><ApproachPassageBadges passages={r.approachPassages??[]}/>{!reference&&view.walks?.[r.id]?<ApproachDirections walk={view.walks[r.id]!}/>:null}
        {!reference&&<ApproachWalkSummary walk={shown.walk}/>}<ApproachPassageList passages={r.approachPassages??[]}/></>:null}
      {!climb&&r.spatial.point?<p>{t('Coordinates')} {r.spatial.point.coordinates[1].toFixed(5)}, {r.spatial.point.coordinates[0].toFixed(5)}
        {r.spatial.horizontalUncertaintyMetres!==null?' ± '+r.spatial.horizontalUncertaintyMetres+' m':''}</p>:null}
      {r.parentOmission?<p>{r.parentOmission.reason}</p>:null}
      <FacilityDetails item={{kind:r.kind,details:{facility:r.facility}}}/>
      {(climb&&!ropedFactsInTopo)||r.kind==='CLIFF'?roped:null}
      <AscentHistory information={r.information} firstAscent={r.roped?.firstAscent} verification={r.verification}/>
      <ClimbingInformation referenceOnly={reference} kind={r.kind} characteristics={climb?withoutRatedQuality(shown.characteristics):reference&&r.kind==='APPROACH'?[]:shown.characteristics} computed={shown.computed} information={r.information} sources={r.sources}
        section="details" approachElsewhere={shownKeys.has('access')} verification={r.verification}/>
    </>;})():null}
    {active==='sources'?<>
      {view.possibleDuplicates.length?<Alert tone="info" title={t('Possible duplicate')} detail={view.possibleDuplicates.map(other=><Button key={other.id} onClick={()=>onSelect?.(other.id)}>{other.name||t('Compare record')}</Button>)} />:null}
      <DiscoveryProvenance origins={r.discoveryOrigins}/>
      <IngestionDetails container={r.container} classification={r.approachClassification} topos={view.media.flatMap(m=>m.preparation?[m.preparation]:[])}/>
      {r.sources.map(s=><p key={s.sourceId+':'+s.subjectId}>{s.url?<a href={s.url} rel="noreferrer" target="_blank">{s.title??s.url}</a>:s.title}</p>)}
      {r.climb?.locationHint?<p>{r.climb.locationHint.description} <UnverifiedTag entry={fieldVerification(r,'climb','locationHint')}/></p>:null}
      {(()=>{const shown=approachDisplayCharacteristics(r);return <ClimbingInformation referenceOnly={reference} kind={r.kind} characteristics={shown.characteristics} computed={shown.computed}
        information={r.information} sources={r.sources} section="sources" verification={r.verification}/>;})()}
      <UnverifiedNotes record={r}/>
      {view.unresolvedSourceFields.length?<Alert tone="info" title={t('Source preference unresolved')} detail={view.unresolvedSourceFields.join(', ')} />:null}
    </>:null}
    {content?.[active]}{actions}
  </section>;
}
