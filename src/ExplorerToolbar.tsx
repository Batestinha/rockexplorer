import {Button,Input} from 'antd';
import {Filter,GitFork,Map,RefreshCw,Search} from 'lucide-react';
import type {ReactNode} from 'react';
import {useExplorerLanguage} from './ExplorerProvider.js';
export type ExplorerView='map'|'list';
export type ExplorerToolbarProps={
  view:ExplorerView;onView:(view:ExplorerView)=>void;query:string;onQuery:(query:string)=>void;
  onRefresh:()=>void;loading?:boolean|undefined;filtersOpen:boolean;onFilters:()=>void;
  leading?:ReactNode;actions?:ReactNode;chips?:ReactNode;
};
export function ExplorerToolbar(props:ExplorerToolbarProps){
  const {t}=useExplorerLanguage();
  return <div className="rockexplorer-toolbar workspace-top-bar" data-explorer-toolbar>
    {props.leading}
    <nav className="rockexplorer-views-nav" aria-label={t('Views')}>
      {([{value:'map',label:'Map',Icon:Map},{value:'list',label:'List',Icon:GitFork}] as const).map(({value,label,Icon})=>
        <Button key={value} type={props.view===value?'primary':'text'} aria-current={props.view===value?'page':undefined}
          icon={<Icon size={18} aria-hidden="true"/>} onClick={()=>props.onView(value)}>{t(label)}</Button>)}
    </nav>
    <Input className="rockexplorer-search" allowClear prefix={<Search size={17} aria-hidden="true"/>}
      aria-label={t('Search places, towns, beaches and points of interest')} placeholder={t('Search places, towns, beaches and POIs')}
      maxLength={240} value={props.query} onChange={event=>props.onQuery(event.target.value)}/>
    <Button aria-label={t('Refresh locations')} icon={<RefreshCw size={16}/>} loading={props.loading===true} onClick={props.onRefresh}/>
    <Button icon={<Filter size={16}/>} aria-expanded={props.filtersOpen} onClick={props.onFilters}>{t('Filters')}</Button>
    {props.actions}{props.chips?<div className="rockexplorer-filter-chips">{props.chips}</div>:null}
  </div>;
}
