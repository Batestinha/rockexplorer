import {z} from 'zod';
import {SourceReferenceSchema} from './climbing/model.js';
import {Alert,Typography} from 'antd';
import {ClimbDetailsSchema} from './climbing/climb-details.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {PublishedTopos} from './PublishedTopos.js';
import type {PublishedMedia} from './climbing/media-views.js';

/** Both applications show the same omissions and the same source-drawn line.
 * Native editing may enrich this image later; viewing never waits for that conversion. */
export function ClimbDeliveryDetails({name,details,media,imageUrl,sources,nameKnown,locationKnown,lineKnown,preparations}:{name:string;details:unknown;sources?:unknown;preparations?:unknown;nameKnown?:boolean|undefined;locationKnown?:boolean|undefined;lineKnown?:boolean|undefined;
  media:readonly PublishedMedia[];
  imageUrl:(photo:{id:string;sha256:string})=>string|undefined}){
  const {t}=useExplorerLanguage(),parsed=ClimbDetailsSchema.safeParse(details);
  if(!parsed.success)return null;
  const value=parsed.data,labels={name:'Name',photograph:'Rock photograph',line:'Drawn line',location:'Precise or estimated position',sector:'Sector',area:'Area',region:'Region'};
  const credits=z.array(SourceReferenceSchema).safeParse(sources);
  const omissions=value.omissions.filter(o=>o.element==='name'?!nameKnown:o.element==='location'?!locationKnown:o.element==='photograph'?!media.some(m=>m.kind==='PHOTO'&&!m.documentaryPhoto&&m.sha256):o.element==='line'?!lineKnown&&!value.drawings.some(d=>media.some(m=>m.kind==='PHOTO'&&m.id===d.photoId&&m.sha256===d.photoSha256)):!value[`${o.element}Id`]);
  return <section aria-label={t('Imported climb')}>
    {value.locationHint?<p><strong>{t('Source whereabouts')}</strong>: {value.locationHint.description}</p>:null}
    {omissions.length?<Alert type="info" message={t('Imported with missing information')} description={<ul>
      {omissions.map(o=><li key={o.element}><strong>{t(labels[o.element])}</strong>: {o.reason}</li>)}
    </ul>}/>:null}
    {credits.success?[...new Map(credits.data.filter(s=>s.title).map(s=>[s.sourceId,s])).values()].map(s=><p key={s.sourceId}><Typography.Text type="secondary">{s.url&&/^https?:/u.test(s.url)?<a href={s.url} target="_blank" rel="noreferrer">{s.title}</a>:s.title}{s.edition?' · '+s.edition:''}{s.guide?' · '+s.guide:''}</Typography.Text></p>):null}
    {value.processing?.length?<Alert type="info" message={t('Processing incomplete')} description={<ul>{value.processing.map(work=><li key={work.key}>{t(work.status==='FAILED'?'Failed':'Pending')}: {work.reason}</li>)}</ul>}/>:null}
    <PublishedTopos media={media} name={name} imageUrl={photo=>photo.sha256?imageUrl({id:photo.id,sha256:photo.sha256}):undefined}/>
  </section>;
}
