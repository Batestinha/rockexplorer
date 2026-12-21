import { Segmented } from "@topomare/ui";
import {useState,type ReactNode} from 'react';

import {useExplorerLanguage} from './ExplorerProvider.js';

/** One search surface in map panels and full lists. Neither result group may
 * inherit the full-height inventory layout and push the other out of view. */
export function SearchResults({records,geography,recordLabel='Climbing places'}:{records:ReactNode;geography:ReactNode;recordLabel?:string}){
  const {t}=useExplorerLanguage();
  const [scope,setScope]=useState('all');
  return <section className="rockexplorer-search-results" aria-label={t('Search results')}>
    <Segmented aria-label={t('Search scope')} value={scope} onChange={setScope} options={[
      {value:'all',label:t('All')},{value:'records',label:t(recordLabel)},{value:'geography',label:t('Places & POIs')} ]} />
    <div className="rockexplorer-search-groups">
      {scope!=='geography'?<div className="rockexplorer-search-records">{records}</div>:null}
      {scope!=='records'?geography:null}
    </div>
  </section>;
}
