import {Button,Input} from 'antd';
import {Filter,GitFork,Map,RefreshCw,Search,X} from 'lucide-react';
import {useEffect,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {useExplorerLanguage} from './ExplorerProvider.js';
export type ExplorerView='map'|'list';
export type ExplorerToolbarProps={
  view:ExplorerView;onView:(view:ExplorerView)=>void;query:string;onQuery:(query:string)=>void;
  onRefresh:()=>void;loading?:boolean|undefined;filtersOpen:boolean;onFilters:()=>void;
  leading?:ReactNode;actions?:ReactNode;chips?:ReactNode;
};
export function ExplorerToolbar(props:ExplorerToolbarProps){
  const {t}=useExplorerLanguage();
  const [compact,setCompact]=useState(false),[searchOpen,setSearchOpen]=useState(Boolean(props.query)),[target,setTarget]=useState<HTMLElement|null>(null);
  useEffect(()=>{const media=window.matchMedia('(max-width:800px), (max-width:1000px) and (max-height:500px)'),change=()=>setCompact(media.matches);
    const slot=document.getElementById('app-shell-mobile-navigation');setTarget(slot);slot?.closest('header')?.setAttribute('data-explorer-mobile-header','true');
    change();media.addEventListener('change',change);return()=>media.removeEventListener('change',change);
  },[]);
  useEffect(()=>{if(props.query)setSearchOpen(true);},[props.query]);
  const views=<nav className="rockexplorer-views-nav" aria-label={t('Views')}>
    {([{value:'map',label:'Map',Icon:Map},{value:'list',label:'List',Icon:GitFork}] as const).map(({value,label,Icon})=>
      <Button key={value} type={props.view===value?'primary':'text'} aria-current={props.view===value?'page':undefined}
        icon={<Icon size={18} aria-hidden="true"/>} onClick={()=>props.onView(value)}>{t(label)}</Button>)}
  </nav>;
  const mobile=compact&&target;

  return <>{mobile?createPortal(<div className="explorer-mobile-navigation">
    <Button type="text" icon={searchOpen?<X size={20}/>:<Search size={20}/>} aria-label={t(searchOpen?'Close search':'Open search')} aria-expanded={searchOpen}
      onClick={()=>{if(searchOpen)props.onQuery('');setSearchOpen(value=>!value);}}/>{views}</div>,target):null}
  <div className="rockexplorer-toolbar" data-explorer-toolbar hidden={Boolean(mobile&&!searchOpen)}>
    {!mobile?props.leading:null}{!mobile?views:null}
    <Input className="rockexplorer-search" allowClear prefix={<Search size={17} aria-hidden="true"/>}
      aria-label={t('Search places, towns, beaches and points of interest')} placeholder={t('Search places, towns, beaches and POIs')}
      maxLength={240} value={props.query} onChange={event=>props.onQuery(event.target.value)}/>
    <Button aria-label={t('Refresh locations')} icon={<RefreshCw size={16}/>} loading={props.loading===true} onClick={props.onRefresh}/>
    <Button icon={<Filter size={16}/>} aria-expanded={props.filtersOpen} onClick={props.onFilters}>{t('Filters')}</Button>
    {props.actions}{props.chips?<div className="rockexplorer-filter-chips">{props.chips}</div>:null}
  </div></>;
}
