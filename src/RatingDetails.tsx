import {Tag,Typography} from 'antd';
import type {ResolvedRatings} from './climbing/ratings.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {GradeChip} from './PlacePresentation.js';
import {UnverifiedTag} from './UnverifiedPresentation.js';
import {fieldVerification,type Verification} from './climbing/unverified.js';
// Where a grade or a quality comes from. With none, the value already reads "Not recorded": no tag repeats it, and an unscaled
// quality's value already says "scale unknown", so its tag only says it comes from the source (2.8.6, a2).
const labels={CONSENSUS:'Community consensus',PROVISIONAL:'Provisional community result',SOURCE:'Source',CREATION:'Starting grade',UNSCALED:'Source scale unknown',NONE:'Not recorded'};
export function RatingDetails({ratings,verification}:{ratings:ResolvedRatings|undefined;verification?:Verification|undefined}){
  const {t}=useExplorerLanguage();if(!ratings)return null;
  const qualityOrigin=ratings.quality.status==='UNSCALED'?'SOURCE':ratings.quality.status;
  return <section className="rockexplorer-ratings" aria-label={t('Grade and quality')}>
    <div><strong>{t('Grade')}</strong> {ratings.grade.value?<GradeChip grade={ratings.grade.value.value}/>:t('Not recorded')}
      {ratings.grade.status!=='NONE'?<Tag>{t(labels[ratings.grade.status])}</Tag>:null}<UnverifiedTag entry={ratings.grade.status==='SOURCE'||ratings.grade.status==='CREATION'?fieldVerification({verification},'grade'):undefined} subject={t('Grade')}/>{ratings.grade.voters?<small>{t('{count} votes',{count:ratings.grade.voters})}</small>:null}</div>
    <div><strong>{t('Quality')}</strong> {ratings.quality.value!==null?`${Number(ratings.quality.value.toFixed(2))} / 3`:
      ratings.quality.status==='UNSCALED'?`${ratings.quality.baseline!.stars} · ${t('scale unknown')}`:t('Not recorded')}
      {ratings.quality.status!=='NONE'?<Tag>{t(labels[qualityOrigin])}</Tag>:null}<UnverifiedTag entry={fieldVerification({verification},'characteristics','QUALITY')}/>{ratings.quality.voters?<small>{t('{count} votes',{count:ratings.quality.voters})}</small>:null}</div>
    {ratings.grade.everEstablished&&ratings.grade.baseline?<><Typography.Text type="secondary">{t('Starting/source grade')}: {ratings.grade.baseline.value}</Typography.Text><UnverifiedTag entry={fieldVerification({verification},'grade')} subject={t('Starting/source grade')}/></>:null}
  </section>;
}
