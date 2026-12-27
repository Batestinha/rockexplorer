import {Accordion,BodyText,Switch} from '@topomare/ui';
import {useState} from 'react';
import {LegendHelp} from './LegendHelp.js';
import {ExplorerDisclosure} from './ExplorerDisclosure.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {useShowObsoleteRecords} from './map/obsolete-presentation.js';
import {legendSections,type ExplorerLegendContent,type LegendGroup} from './legend-sections.js';
export * from './legend-sections.js';

const SECTIONS_KEY='rockexplorer-legend-sections-v1';
/** The map legend. Every section collapses; toggles change the same settings as Layers and Filters. */
export function MapLegend({content,open,onOpenChange}:{content:ExplorerLegendContent;open:boolean;onOpenChange:(open:boolean)=>void}){
  const {t}=useExplorerLanguage(),showObsolete=useShowObsoleteRecords();
  const [closed,setClosed]=useState<Record<string,boolean>>(()=>{try{return JSON.parse(sessionStorage.getItem(SECTIONS_KEY)??'null')??{};}catch{return {};}});
  const section=({key,title,body,toggle,help}:LegendGroup)=>body===null&&toggle?
    <div key={key} className="map-key-section map-tool-toggle" data-legend-section={key}>
      <span>{t(title)}{help?<LegendHelp label={t(title)}>{t(help)}</LegendHelp>:null}</span>
      <Switch size="small" aria-label={t('Show {layer}',{layer:t(title)})} checked={toggle.checked} onChange={toggle.onChange}/>
    </div>:<Accordion flat size="small" className="map-key-section"
    key={key} data-legend-section={key} aria-label={t(title)} value={closed[key]?[]:[key]}
    onValueChange={keys=>{
      const next={...closed,[key]:!keys.includes(key)};
      setClosed(next);
      try{sessionStorage.setItem(SECTIONS_KEY,JSON.stringify(next));}catch{/* Session storage is optional. */}
    }} sections={[{key,label:t(title),extra:<span className="map-key-switch">
      {help?<LegendHelp label={t(title)}>{t(help)}</LegendHelp>:null}
      {toggle?<Switch size="small" aria-label={t('Show {layer}',{layer:t(title)})} checked={toggle.checked} onChange={toggle.onChange}/>:null}
    </span>,children:<div className="map-key-body" data-off={toggle&&!toggle.checked?'true':undefined}>{body}</div>}]} />;
  const sections=open?legendSections(content,t,showObsolete).map(section):[];
  return <ExplorerDisclosure className="rockdev-map-key" title="Legend" label="Map legend" open={open} onOpenChange={onOpenChange}>
    <div className="map-key-content">{!open?null:sections.length?sections:<BodyText type="secondary">{t('Nothing on the map needs a key here. Zoom in or turn on layers.')}</BodyText>}</div>
  </ExplorerDisclosure>;
}
