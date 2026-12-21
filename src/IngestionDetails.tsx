import { Alert } from "@topomare/ui";

import {ContainerPreparationSchema,TopoPreparationSchema,ApproachClassificationSchema} from './climbing/ingestion-preparation.js';
import {useExplorerLanguage} from './ExplorerProvider.js';

/** Present producer decisions verbatim; no geographic or preference calculation. */
export function IngestionDetails({container,classification,topos}:{container?:unknown;classification?:unknown;topos?:unknown}){
 const {t}=useExplorerLanguage(),c=ContainerPreparationSchema.safeParse(container),a=ApproachClassificationSchema.safeParse(classification);
 const photos=Array.isArray(topos)?topos.flatMap(value=>{const p=TopoPreparationSchema.safeParse(value);return p.success?[p.data]:[];}):[];
 const missing={parking:'Parking',approach:'Approach',parking_connection:'Connection from parking',sector_border:'Connection to sector border'};
 return <>
  {c.success&&c.data.access&&!c.data.access.complete?<p>{t('Missing access information')}: {c.data.access.missing.map(key=>t(missing[key])).join(' · ')}</p>:null}
  {a.success?<section aria-label={t('Source approach classification')}>
   <p><strong>{t('Distance')}</strong>: {a.data.distance.metres===null?t('Unknown'):`${Math.round(a.data.distance.metres)} m`}</p>
   <p><strong>{t('Steepness')}</strong>: {t(a.data.steepness.rating)} · {a.data.steepness.reason}</p>
   <p><strong>{t('Exposure')}</strong>: {t(a.data.exposure.rating)} · {a.data.exposure.reason}</p>
   <p>{a.data.preference.preferred?t('Preferred approach'):t('Alternative approach')}{a.data.preference.uncertain?' · '+t('Comparison includes unknown information'):''}</p>
  </section>:null}
  {photos.filter(p=>p.outcome==='ORIGINAL_PRESERVED').map(p=><Alert key={p.verificationId} tone="info" title={t('Original topo photograph preserved')} detail={p.reason} />)}
 </>;
}
