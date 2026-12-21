import { Segmented } from "@topomare/ui";
import type {ReactNode} from 'react';

import {useExplorerLanguage} from './ExplorerProvider.js';
export function ListQuickViews<T extends string>({value,onChange,extra=[]}:{value:T;onChange:(value:T)=>void;extra?:readonly {value:T;label:string}[]}){
  const {t}=useExplorerLanguage();return <Segmented className="explore-quick-views" aria-label={t('List views')} value={value} onChange={value=>onChange(value as T)} options={[{value:'all',label:t('All places')},{value:'recent',label:t('Recently edited')},...extra.map(item=>({...item,label:t(item.label)}))]} />;
}
/** One list frame, scroll owner and quick-view position in both applications.
 * Workflow-specific filters and notices occupy slots; records use ListView. */
export function ListSurface({children,views,notice,hidden=false}:{children:ReactNode;views?:ReactNode;notice?:ReactNode;hidden?:boolean}){
  const {t}=useExplorerLanguage();
  return <section className="rockexplorer-list-surface" hidden={hidden} aria-label={t('Places list')}>
    {views}{notice}<div className="rockexplorer-list-surface-body">{children}</div>
  </section>;
}
