import {ApproachDirections} from './ApproachDirections.js';
import type {ReactNode} from 'react';
import {Alert,Button,Space,Tag} from 'antd';
import type {RecordViewV2} from './climbing/record-view.js';
import type {ClimbingRecord} from './climbing/model.js';
import {RatingDetails} from './RatingDetails.js';
import {RopedDetails} from './RopedDetails.js';
import {ClimbingInformation} from './ClimbingInformation.js';
import {ClimbDeliveryDetails} from './ClimbDeliveryDetails.js';
import {PublishedTopos,topoListedClimbIds} from './PublishedTopos.js';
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
import {AccessCard} from './AccessPresentation.js';

function recordKindLabel(kind:ClimbingRecord['kind']){
  if(kind in placeKindPresentation)return placeKindPresentation[kind as keyof typeof placeKindPresentation].label;
  return ({PROBLEM:'Problem',ROUTE:'Route',PITCH:'Pitch',PARKING:'Parking',APPROACH:'Approach',PATH_SEGMENT:'Path segment'} as Partial<Record<ClimbingRecord['kind'],string>>)[kind]??kind;
}

export function RecordNavigation({view,section,onSection,onSelect}:{view:RecordViewV2;section:PlaceSection;
  onSection:(section:PlaceSection)=>void;onSelect:(id:string)=>void}){
  const {t}=useExplorerLanguage(),record=view.record;
  return <><Space className="rockexplorer-record-summary" wrap><Tag>{t(recordKindLabel(record.kind))}</Tag>
    {record.kind!=='CLIMBING_FACILITY'&&record.kind!=='SEARCH_AREA'?<Tag>{t(lifecyclePresentation[record.stage].label)}</Tag>:null}
    {record.grade?<GradeChip grade={record.grade.value}/>:null}
    </Space><PlaceBreadcrumb ancestors={view.ancestors.map(a=>({placeId:a.id,name:a.name}))} current={climbingRecordName(record)} onSelect={onSelect}/>
    <div aria-label="Sources">{view.credits.map(credit=><Tag key={credit.label+':'+(credit.url??'')}>{credit.url?
      <a href={credit.url} target="_blank" rel="noreferrer">{credit.label}</a>:credit.label}</Tag>)}</div>
    <PlaceSections kind={view.record.kind} active={section} onChange={key=>onSection(key as PlaceSection)}/></>;
}

export function RecordDetails({view,section,imageUrl,onSelect,onRoute,actions}:{view:RecordViewV2;section:PlaceSection;
  imageUrl:(media:ClimbingRecord['media'][number])=>string|undefined;
  onSelect?:((id:string)=>void)|undefined;onRoute?:((coordinate:[number,number])=>void)|undefined;actions?:ReactNode}){
  const {t}=useExplorerLanguage(),r=view.record;
  const item={id:r.id,kind:r.kind,name:r.name,details:{roped:r.roped,route:r.route,pitch:r.pitch,cliff:r.cliff,gradeConversion:r.gradeConversion}};
  // The climbs the topos below already list (a climb record shows its own media, not a legend of its children).
  const onTopo=r.climb?new Set<string>():new Set([...topoListedClimbIds(view.media)].filter(id=>view.children.some(c=>c.id===id&&isClimb(c.kind))));
  const listed=view.children.filter(child=>!onTopo.has(child.id));
  return <section className="rockexplorer-record-details" data-record-id={r.id} data-section={section}>
    {section==='overview'?<><RatingDetails ratings={r.ratings}/><p style={{whiteSpace:'pre-wrap'}}>{r.description||t('Not recorded')}</p>
      {r.kind==='PARKING'&&r.parkingEstimate?<Tag>{t('Estimated parking')}</Tag>:null}
      {!isClimb(r.kind)&&r.spatial.point?<p>{t('Coordinates')} {r.spatial.point.coordinates[1].toFixed(5)}, {r.spatial.point.coordinates[0].toFixed(5)}
        {r.spatial.horizontalUncertaintyMetres!==null?' ± '+r.spatial.horizontalUncertaintyMetres+' m':''}</p>:null}
      {r.parentOmission?<p>{r.parentOmission.reason}</p>:null}
      <FacilityDetails item={{kind:r.kind,details:{facility:r.facility}}}/>
      {view.possibleDuplicates.length?<Alert type="info" message={t('Possible duplicate')} description={view.possibleDuplicates.map(other=><Button key={other.id} onClick={()=>onSelect?.(other.id)}>{other.name||t('Compare record')}</Button>)}/>:null}
      {!['PROBLEM','ROUTE','PITCH'].includes(r.kind)?<p>{t('{count} climbs',{count:view.counts.climbs})} · {t('{count} pitches',{count:view.counts.pitches})}</p>:null}</>:null}
    {section==='climbing'?<>
      {/* A climb a topo below lists in its legend is not listed here as well: only the place's other children and the
          climbs on no topo remain (user 2026-11-19: no duplicated lists in either app). */}
      {listed.length?<div className="rockexplorer-record-children">
        {onTopo.size&&listed.some(child=>isClimb(child.kind))?<h5>{t('Not on a topo')}</h5>:null}
        {listed.map(child=><div key={child.id}>
        <Button type="link" onClick={()=>onSelect?.(child.id)}>{child.name}</Button><Tag>{t(recordKindLabel(child.kind))}</Tag>
        {child.grade?<span>{child.grade}</span>:null}</div>)}</div>:null}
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
      {view.access.map(access=><AccessCard key={access.id} name={access.name} kind={access.kind==='PARKING'?'parking':'approach'}
        id={`access-${access.kind.toLowerCase()}-${access.id}`}
        {...(onRoute&&access.kind==='PARKING'&&access.spatial.point?{onRoute:()=>onRoute(access.spatial.point!.coordinates)}:{})}
        {...(onSelect?{onOpen:()=>onSelect(access.id)}:{})}><p style={{whiteSpace:'pre-wrap'}}>{access.description||t('Not recorded')}</p>
        {view.walks?.[access.id]?<ApproachDirections walk={view.walks[access.id]!}/>:null}
        {access.parkingEstimate?<Tag>{t('Estimated parking')}</Tag>:null}
        <ClimbingInformation kind={access.kind} characteristics={access.characteristics} information={access.information} section="access"/>
      </AccessCard>)}</>:null}
    {section!=='overview'?<ClimbingInformation kind={r.kind} characteristics={r.characteristics} information={r.information} sources={r.sources} section={section}/>:null}
    {section==='sources'?<>
      <DiscoveryProvenance origins={r.discoveryOrigins}/>
      <IngestionDetails container={r.container} classification={r.approachClassification} topos={view.media.flatMap(m=>m.preparation?[m.preparation]:[])}/>
      {r.sources.map(s=><p key={s.sourceId+':'+s.subjectId}>{s.url?<a href={s.url} rel="noreferrer" target="_blank">{s.title??s.url}</a>:s.title}</p>)}
      {r.climb?.locationHint?<p>{r.climb.locationHint.description}</p>:null}
      {view.unresolvedSourceFields.length?<Alert type="info" message={t('Source preference unresolved')} description={view.unresolvedSourceFields.join(', ')}/>:null}
    </>:null}{actions}
  </section>;
}
