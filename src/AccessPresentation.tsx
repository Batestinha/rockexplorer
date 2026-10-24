import type {ReactNode} from 'react';
import {Button,Dropdown,Tag} from 'antd';
import {EllipsisVertical,Navigation} from 'lucide-react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import type {ProblemMenuAction} from './PlacePresentation.js';

/** Shared parking and approach surface; adapters provide data and permitted actions. */
export function AccessCard({id,name,kind,children,actions,onOpen,onRoute}:{id?:string;name:string;kind:'parking'|'approach'|'unassigned';
 children?:ReactNode;actions?:readonly ProblemMenuAction[];onOpen?:()=>void;onRoute?:()=>void}){
 const {t}=useExplorerLanguage();return <article id={id} className={`rockexplorer-access-card rockexplorer-access-card--${kind}`} aria-label={name}>
  <header>{onOpen?<Button type="link" onClick={onOpen}>{name}</Button>:<strong>{name}</strong>}
   {actions?.length?<Dropdown trigger={['click']} menu={{items:actions.map(({onSelect,...item})=>({...item,onClick:onSelect}))}}>
    <Button type="text" aria-label={t('Actions for {name}',{name})} icon={<EllipsisVertical size={18}/>}/>
   </Dropdown>:null}</header>
  {onRoute?<Button className="rockexplorer-access-route" icon={<Navigation size={15}/>} onClick={onRoute}>{t('Route to here')}</Button>:null}
  {children}
 </article>;
}
export function AccessSummary({items}:{items:readonly {label:string;value:ReactNode}[]}){
 return <dl className="rockexplorer-access-summary">{items.map(item=><div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>;
}
export type AccessRating={label:string;stars:1|2|3|undefined;basis:'calculated'|'estimated'|'manual'|'unknown';detail?:string};
export function AccessRatingTags({values}:{values:readonly AccessRating[]}){
 const {t}=useExplorerLanguage();return <div className="rockexplorer-access-ratings">{values.map(value=><Tag key={value.label}
  title={[t(value.basis==='manual'?'Manual override':value.basis==='estimated'?'Estimated':value.basis==='calculated'?'Calculated':'Unknown'),value.detail].filter(Boolean).join(' · ')}>
  {value.label} {value.stars?'★'.repeat(value.stars):'—'}{value.basis==='manual'?<span aria-label={t('Manual override')}> ✎</span>:value.basis==='estimated'?<span aria-label={t('Estimated')}> ≈</span>:null}
 </Tag>)}</div>;
}
