import {useExplorerLanguage} from './ExplorerProvider.js';
import {DiscoveryOriginSchema,type DiscoveryOrigin} from './climbing/discovery-provenance.js';
/** The places remain discoverable with their lineage after their leads leave the map. */
export function DiscoveryProvenance({origins}:{origins:unknown}){
  const {t}=useExplorerLanguage(),parsed=DiscoveryOriginSchema.array().max(4096).safeParse(origins);
  if(!parsed.success||!parsed.data.length)return null;
  return <section aria-label={t('Discovery provenance')}><strong>{t('Discovery provenance')}</strong><ul>{parsed.data.map((origin:DiscoveryOrigin)=><li key={origin.sourceOwner+':'+origin.leadId}>
    {t(origin.leadKind==='SEARCH_AREA'?'Found in a search area':'Converted or found through an opportunity')}: {origin.url?<a href={origin.url} target="_blank" rel="noreferrer">{origin.title??t('Source record')}</a>:origin.title??t(origin.scope==='AREA'?'Area opportunity':'Direct opportunity')}
  </li>)}</ul></section>;
}
