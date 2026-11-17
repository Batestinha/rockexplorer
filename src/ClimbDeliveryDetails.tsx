import {z} from 'zod';
import {SourceReferenceSchema} from './climbing/model.js';
import {Alert,Typography} from 'antd';
import {ClimbDetailsSchema} from './climbing/climb-details.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {canOverlaySourcePhoto} from './climbing/topo-display.js';

/** Both applications show the same omissions and the same source-drawn line.
 * Native editing may enrich this image later; viewing never waits for that conversion. */
export function ClimbDeliveryDetails({name,details,media,imageUrl,sources,nameKnown,locationKnown,lineKnown,preparations}:{name:string;details:unknown;sources?:unknown;preparations?:unknown;nameKnown?:boolean|undefined;locationKnown?:boolean|undefined;lineKnown?:boolean|undefined;
  media:readonly {id:string;kind:string;sha256?:string|null|undefined;attribution?:string|undefined;preparation?:unknown}[];
  imageUrl:(photo:{id:string;sha256:string})=>string|undefined}){
  const {t}=useExplorerLanguage(),parsed=ClimbDetailsSchema.safeParse(details);
  if(!parsed.success)return null;
  const value=parsed.data,labels={name:'Name',photograph:'Rock photograph',line:'Drawn line',location:'Precise or estimated position',sector:'Sector',area:'Area',region:'Region'};
  const credits=z.array(SourceReferenceSchema).safeParse(sources);
  const omissions=value.omissions.filter(o=>o.element==='name'?!nameKnown:o.element==='location'?!locationKnown:o.element==='photograph'?!media.some(m=>m.kind==='PHOTO'&&m.sha256):o.element==='line'?!lineKnown&&!value.drawings.some(d=>media.some(m=>m.kind==='PHOTO'&&m.id===d.photoId&&m.sha256===d.photoSha256)):!value[`${o.element}Id`]);
  return <section aria-label={t('Imported climb')}>
    {value.locationHint?<p><strong>{t('Source whereabouts')}</strong>: {value.locationHint.description}</p>:null}
    {omissions.length?<Alert type="info" message={t('Imported with missing information')} description={<ul>
      {omissions.map(o=><li key={o.element}><strong>{t(labels[o.element])}</strong>: {o.reason}</li>)}
    </ul>}/>:null}
    {credits.success?[...new Map(credits.data.filter(s=>s.title).map(s=>[s.sourceId,s])).values()].map(s=><p key={s.sourceId}><Typography.Text type="secondary">{s.url&&/^https?:/u.test(s.url)?<a href={s.url} target="_blank" rel="noreferrer">{s.title}</a>:s.title}{s.edition?' · '+s.edition:''}{s.guide?' · '+s.guide:''}</Typography.Text></p>):null}
    {media.filter(m=>['PHOTO','TOPO'].includes(m.kind)&&m.sha256).map(photo=>{
      const url=imageUrl({id:photo.id,sha256:photo.sha256!});if(!url)return null;
      const drawings=value.drawings.filter(d=>d.photoId===photo.id&&d.photoSha256===photo.sha256);
      const overlay=canOverlaySourcePhoto(photo,preparations);
      return <figure key={photo.id} style={{margin:'12px 0'}}><div style={{position:'relative'}}>
        <img src={url} alt={name||t('Unnamed climb')} style={{display:'block',width:'100%',height:'auto'}} loading="lazy"/>
        {drawings.length&&overlay?<svg aria-label={t('Drawn line')} viewBox="0 0 1 1" preserveAspectRatio="none"
          style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}}>
          {drawings.map((d,i)=><polyline key={i} points={d.points.map(p=>`${p.x},${p.y}`).join(' ')} fill="none"
            stroke="#ff375f" strokeWidth="3" vectorEffect="non-scaling-stroke"/>)}
        </svg>:null}</div>{drawings.length&&!overlay&&photo.kind==='PHOTO'?<Typography.Paragraph type="secondary">{t('Source photo · cleanup not verified')}</Typography.Paragraph>:null}
        {photo.attribution?<figcaption><Typography.Text type="secondary">{photo.attribution}</Typography.Text></figcaption>:null}</figure>;
    })}
  </section>;
}
