import {ApproachDirections} from './ApproachDirections.js';
import type {ReactNode} from 'react';
import {Alert,Button,Space,Tag} from 'antd';
import type {RecordViewV2} from './climbing/record-view.js';
import type {ClimbingRecord} from './climbing/model.js';
import {RatingDetails} from './RatingDetails.js';
import {RopedDetails} from './RopedDetails.js';
import {ClimbingInformation} from './ClimbingInformation.js';
import {ClimbDeliveryDetails} from './ClimbDeliveryDetails.js';
import {PublishedTopos} from './PublishedTopos.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import type {PlaceSection} from './PlacePresentation.js';
import {GradeChip,PlaceBreadcrumb,PlaceSections} from './PlacePresentation.js';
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
import {UnverifiedNotes,UnverifiedSummary,UnverifiedTag} from './UnverifiedPresentation.js';
import {fieldVerification} from './climbing/unverified.js';

function recordKindLabel(kind:ClimbingRecord['kind']){
  if(kind in placeKindPresentation)return placeKindPresentation[kind as keyof typeof placeKindPresentation].label;
  return ({PROBLEM:'Problem',ROUTE:'Route',PITCH:'Pitch',PARKING:'Parking',APPROACH:'Approach',PATH_SEGMENT:'Path segment'} as Partial<Record<ClimbingRecord['kind'],string>>)[kind]??kind;
}

export function RecordNavigation({view,section,onSection,onSelect}:{view:RecordViewV2;section:PlaceSection;
  onSection:(section:PlaceSection)=>void;onSelect:(id:string)=>void}){
  const {t}=useExplorerLanguage(),record=view.record;
  return <><Space className="rockexplorer-record-summary" wrap><Tag>{t(recordKindLabel(record.kind))}</Tag>
    {record.kind!=='CLIMBING_FACILITY'&&record.kind!=='SEARCH_AREA'?<Tag>{t(lifecyclePresentation[record.stage].label)}</Tag>:null}
    {record.grade?<GradeChip grade={record.grade.value}/>:null}<UnverifiedTag entry={fieldVerification(record,'grade')} subject={t('Grade')}/>
    <UnverifiedTag entry={fieldVerification(record,'name')??(record.name?undefined:fieldVerification(record,'printedLabel'))} subject={t('Name')}/><ObsoleteTag record={record}/>
    </Space><PlaceBreadcrumb ancestors={view.ancestors.map(a=>({placeId:a.id,name:a.name}))} current={climbingRecordName(record)} onSelect={onSelect}/>
    <div aria-label="Sources">{view.credits.map(credit=><Tag key={credit.label+':'+(credit.url??'')}>{credit.url?
      <a href={credit.url} target="_blank" rel="noreferrer">{credit.label}</a>:credit.label}</Tag>)}</div>
    <PlaceSections kind={view.record.kind} active={section} onChange={key=>onSection(key as PlaceSection)}/></>;
}

export function RecordDetails({view,section,imageUrl,onSelect,onRoute,actions}:{view:RecordViewV2;section:PlaceSection;
  imageUrl:(media:ClimbingRecord['media'][number])=>string|undefined;
  onSelect?:((id:string)=>void)|undefined;onRoute?:((coordinate:[number,number])=>void)|undefined;actions?:ReactNode}){
  const {t}=useExplorerLanguage(),r=view.record;
  const item={id:r.id,kind:r.kind,name:r.name,details:{roped:r.roped,route:r.route,pitch:r.pitch,cliff:r.cliff,gradeConversion:r.gradeConversion,verification:r.verification}};
  return <section className="rockexplorer-record-details" data-record-id={r.id} data-section={section} data-obsolete={r.obsolete?'true':undefined}>
    <ObsoleteNotice record={r}/><UnverifiedSummary record={r}/>
    {section==='overview'?<><RatingDetails ratings={r.ratings} verification={r.verification}/><p style={{whiteSpace:'pre-wrap'}}>{r.description||t('Not recorded')}</p>
      <UnverifiedTag entry={fieldVerification(r,'description')} subject={t('Description')}/>
      {r.kind==='PARKING'&&r.parkingEstimate?<Tag>{t('Estimated parking')}</Tag>:null}
      {!isClimb(r.kind)&&r.spatial.point?<p>{t('Coordinates')} {r.spatial.point.coordinates[1].toFixed(5)}, {r.spatial.point.coordinates[0].toFixed(5)}
        {r.spatial.horizontalUncertaintyMetres!==null?' ± '+r.spatial.horizontalUncertaintyMetres+' m':''}</p>:null}
      {r.parentOmission?<p>{r.parentOmission.reason}</p>:null}
      <FacilityDetails item={{kind:r.kind,details:{facility:r.facility}}}/>
      {view.possibleDuplicates.length?<Alert type="info" message={t('Possible duplicate')} description={view.possibleDuplicates.map(other=><Button key={other.id} onClick={()=>onSelect?.(other.id)}>{other.name||t('Compare record')}</Button>)}/>:null}
      {!['PROBLEM','ROUTE','PITCH'].includes(r.kind)?<p>{t('{count} climbs',{count:view.counts.climbs})} · {t('{count} pitches',{count:view.counts.pitches})}</p>:null}</>:null}
    {section==='climbing'?<>
      {view.children.length?<div className="rockexplorer-record-children">{view.children.map(child=><div key={child.id}>
        <Button type="link" onClick={()=>onSelect?.(child.id)}>{child.name}</Button><Tag>{t(recordKindLabel(child.kind))}</Tag>
        <UnverifiedTag entry={fieldVerification(child,'name')} subject={t('Name')}/>
        {child.grade?<span>{child.grade}</span>:null}<UnverifiedTag entry={fieldVerification(child,'grade')} subject={t('Grade')}/></div>)}</div>:null}
      {r.climb?<ClimbDeliveryDetails name={r.name} nameKnown={Boolean(r.name)} details={r.climb} media={view.media}
        lineKnown={view.media.some(m=>m.publication?.expectedClimbIds.includes(r.id))}
        imageUrl={photo=>{const m=view.media.find(m=>m.id===photo.id&&m.sha256===photo.sha256);return m?imageUrl(m):undefined;}}/>:
        <PublishedTopos name={r.name} media={view.media} imageUrl={imageUrl} onClimb={onSelect}
          problems={view.children.filter(c=>['PROBLEM','ROUTE','PITCH'].includes(c.kind)).map(climb=>({id:climb.id,name:climb.name,grade:climb.grade,
            protectionStyle:climb.kind==='PROBLEM'?undefined:climb.roped?.protectionStyle??'UNKNOWN',
            onOpen:onSelect?()=>onSelect(climb.id):undefined}))}/>}
      <RopedDetails item={item} related={view.children.map(r=>({id:r.id,kind:r.kind,name:r.name,details:{roped:r.roped,gradeValue:r.grade}}))} {...(onSelect?{onSelect}:{})} section="climbing"/>
    </>:null}
    {section==='history'?<RopedDetails item={item} section="history"/>:null}
    {section==='access'?<>{view.walks?.[r.id]?<ApproachDirections walk={view.walks[r.id]!}/>:null}<SourceMaps maps={sourceMapViews(r.media,imageUrl)}/>
      {view.access.map(access=>{const shown=approachDisplayCharacteristics(access);
        return <AccessCard key={access.id} name={access.name} kind={access.kind==='PARKING'?'parking':'approach'}
        id={`access-${access.kind.toLowerCase()}-${access.id}`}
        {...(onRoute&&access.kind==='PARKING'&&access.spatial.point?{onRoute:()=>onRoute(access.spatial.point!.coordinates)}:{})}
        obsolete={access.obsolete} sources={access.sources} preferred={access.kind==='APPROACH'&&shownPreferred(access)}
        border={access.kind!=='APPROACH'?undefined:access.approachTerminal?.outcome==='UNREACHED'?{outcome:'UNREACHED',gapMetres:access.approachTerminal.gapMetres}:
          access.approachTerminal?.outcome==='STARTS_INSIDE'?{outcome:'STARTS_INSIDE'}:undefined}
        {...(onSelect?{onOpen:()=>onSelect(access.id)}:{})}>
        <UnverifiedTag entry={fieldVerification(access,'name')} subject={t('Name')}/>
        {access.description?<><p style={{whiteSpace:'pre-wrap'}}>{access.description}</p><UnverifiedTag entry={fieldVerification(access,'description')} subject={t('Description')}/></>:
          shown.characteristics.length||shown.walk?null:<p>{t('Not recorded')}</p>}
        {view.walks?.[access.id]?<ApproachDirections walk={view.walks[access.id]!}/>:null}
        {access.parkingEstimate?<Tag>{t('Estimated parking')}</Tag>:null}
        <ApproachWalkSummary walk={shown.walk}/>
        <ClimbingInformation kind={access.kind} characteristics={shown.characteristics} computed={shown.computed} information={access.information} section="access" verification={access.verification}/>
      </AccessCard>;})}</>:null}
    {section!=='overview'?(()=>{const shown=approachDisplayCharacteristics(r);return <>
      {section==='access'?<ApproachWalkSummary walk={shown.walk}/>:null}
      <ClimbingInformation kind={r.kind} characteristics={shown.characteristics} computed={shown.computed} information={r.information} sources={r.sources} section={section} verification={r.verification}/></>;})():null}
    {section==='sources'?<>
      <DiscoveryProvenance origins={r.discoveryOrigins}/>
      <IngestionDetails container={r.container} classification={r.approachClassification} topos={view.media.flatMap(m=>m.preparation?[m.preparation]:[])}/>
      {r.sources.map(s=><p key={s.sourceId+':'+s.subjectId}>{s.url?<a href={s.url} rel="noreferrer" target="_blank">{s.title??s.url}</a>:s.title}</p>)}
      {r.climb?.locationHint?<p>{r.climb.locationHint.description} <UnverifiedTag entry={fieldVerification(r,'climb','locationHint')}/></p>:null}
      <UnverifiedNotes record={r}/>
      {view.unresolvedSourceFields.length?<Alert type="info" message={t('Source preference unresolved')} description={view.unresolvedSourceFields.join(', ')}/>:null}
    </>:null}{actions}
  </section>;
}
