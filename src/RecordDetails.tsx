import type {ReactNode} from 'react';
import {Alert,Button,Tag} from 'antd';
import type {RecordViewV2} from './climbing/record-view.js';
import type {ClimbingRecord} from './climbing/model.js';
import {RatingDetails} from './RatingDetails.js';
import {RopedDetails} from './RopedDetails.js';
import {ClimbingInformation} from './ClimbingInformation.js';
import {ClimbDeliveryDetails} from './ClimbDeliveryDetails.js';
import {PublishedTopos} from './PublishedTopos.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import type {PlaceSection} from './PlacePresentation.js';
import {PlaceBreadcrumb,PlaceSections} from './PlacePresentation.js';
import {SourceMaps,sourceMapViews} from './SourceMaps.js';
import {FacilityDetails} from './FacilityDetails.js';
import {AccessCard} from './AccessPresentation.js';

export function RecordNavigation({view,section,onSection,onSelect}:{view:RecordViewV2;section:PlaceSection;
  onSection:(section:PlaceSection)=>void;onSelect:(id:string)=>void}){
  return <><PlaceBreadcrumb ancestors={view.ancestors.map(a=>({placeId:a.id,name:a.name}))} current={view.record.name} onSelect={onSelect}/>
    <div aria-label="Sources">{view.credits.map(credit=><Tag key={credit.label+':'+(credit.url??'')}>{credit.url?
      <a href={credit.url} target="_blank" rel="noreferrer">{credit.label}</a>:credit.label}</Tag>)}</div>
    <PlaceSections kind={view.record.kind} active={section} onChange={key=>onSection(key as PlaceSection)}/></>;
}

export function RecordDetails({view,section,imageUrl,onSelect,actions}:{view:RecordViewV2;section:PlaceSection;
  imageUrl:(media:ClimbingRecord['media'][number])=>string|undefined;
  onSelect?:((id:string)=>void)|undefined;actions?:ReactNode}){
  const {t}=useExplorerLanguage(),r=view.record;
  const item={id:r.id,kind:r.kind,name:r.name,details:{roped:r.roped,route:r.route,pitch:r.pitch,cliff:r.cliff,gradeConversion:r.gradeConversion}};
  return <section className="rockexplorer-record-details" data-record-id={r.id} data-section={section}>
    {section==='overview'?<><RatingDetails ratings={r.ratings}/><p style={{whiteSpace:'pre-wrap'}}>{r.description||t('Not recorded')}</p>
      <FacilityDetails item={{kind:r.kind,details:{facility:r.facility}}}/>
      {view.possibleDuplicates.length?<Alert type="info" message={t('Possible duplicate')} description={view.possibleDuplicates.map(other=><Button key={other.id} onClick={()=>onSelect?.(other.id)}>{other.name||t('Compare record')}</Button>)}/>:null}
      {!['PROBLEM','ROUTE','PITCH'].includes(r.kind)?<p>{t('{count} climbs',{count:view.counts.climbs})} · {t('{count} pitches',{count:view.counts.pitches})}</p>:null}</>:null}
    {section==='climbing'?<>
      {view.children.length?<div className="rockexplorer-record-children">{view.children.map(child=><div key={child.id}>
        <Button type="link" onClick={()=>onSelect?.(child.id)}>{child.name}</Button><Tag>{t(child.kind==='PROBLEM'?'Problem':child.kind==='ROUTE'?'Route':child.kind==='PITCH'?'Pitch':child.kind.charAt(0)+child.kind.slice(1).toLowerCase())}</Tag>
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
    {section==='access'?<><SourceMaps maps={sourceMapViews(view.media,imageUrl)}/>
      {view.access.map(access=><AccessCard key={access.id} name={access.name} kind={access.kind==='PARKING'?'parking':'approach'}
        {...(onSelect?{onOpen:()=>onSelect(access.id)}:{})}><p style={{whiteSpace:'pre-wrap'}}>{access.description||t('Not recorded')}</p>
        <ClimbingInformation kind={access.kind} characteristics={access.characteristics} information={access.information} section="access"/>
      </AccessCard>)}</>:null}
    {section!=='overview'?<ClimbingInformation kind={r.kind} characteristics={r.characteristics} information={r.information} sources={r.sources} section={section}/>:null}
    {section==='sources'?<>
      {r.sources.map(s=><p key={s.sourceId+':'+s.subjectId}>{s.url?<a href={s.url} rel="noreferrer" target="_blank">{s.title??s.url}</a>:s.title}</p>)}
      {r.climb?.locationHint?<p>{r.climb.locationHint.description}</p>:null}
      {view.unresolvedSourceFields.length?<Alert type="info" message={t('Source preference unresolved')} description={view.unresolvedSourceFields.join(', ')}/>:null}
    </>:null}{actions}
  </section>;
}
