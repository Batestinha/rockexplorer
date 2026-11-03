import {useState,type ReactNode} from 'react';
import {Checkbox,Switch,Typography} from 'antd';
import {POI_CATEGORIES} from './map/map-annotations.js';
import type {PoiCategory} from './map/presentation-types.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {ExplorerDisclosure} from './ExplorerDisclosure.js';
export interface MapLayerControls {
  open:boolean;onOpenChange:(open:boolean)=>void;view:ReactNode;
  namesEnabled:boolean;onNamesEnabled:(visible:boolean)=>void;
  roadsEnabled?:boolean;roadsAvailable?:boolean;onRoadsEnabled?:(visible:boolean)=>void;
  trailsEnabled:boolean;trailsAvailable:boolean;onTrailsEnabled:(visible:boolean)=>void;
  viaFerratasEnabled?:boolean;onViaFerratasEnabled?:(visible:boolean)=>void;officialRoutes?:ReactNode;
  poisEnabled:boolean;poisAvailable:boolean;onPoisEnabled:(visible:boolean)=>void;
  approachesEnabled?:boolean;onApproachesEnabled?:(visible:boolean)=>void;
  parkingEnabled?:boolean;onParkingEnabled?:(visible:boolean)=>void;
  poiCategories?:readonly string[];onPoiCategoryChange?:(category:PoiCategory,enabled:boolean)=>void;preferenceError?:string|undefined;
  rasters:ReactNode;datasets?:ReactNode;extensions?:ReactNode;credits?:ReactNode;
}
export function MapLayers({controls}:{controls:MapLayerControls}){
  const {t}=useExplorerLanguage();
  const [sections,setSections]=useState(()=>{try{return JSON.parse(sessionStorage.getItem('rockexplorer-layer-sections-v1')??'null')??{paths:true,environment:false};}catch{return {paths:true,environment:false};}});
  const section=(key:string,title:string,content:ReactNode)=><details className="legend-control-group" data-map-control-section={key} open={sections[key]===true}
    onToggle={event=>{const open=event.currentTarget.open;if(sections[key]===open)return;const next={...sections,[key]:open};setSections(next);try{sessionStorage.setItem('rockexplorer-layer-sections-v1',JSON.stringify(next));}catch{}}}>
    <summary>{t(title)}</summary>{content}</details>;
  return <ExplorerDisclosure className="rockdev-map-legend" title="Layers" label="Map legend and controls" open={controls.open} onOpenChange={controls.onOpenChange}>
    <div className="map-legend-content">
      {/* A closed panel renders nothing but its credits: every control here would otherwise re-render with each map update. */}
      {controls.open?<><section className="legend-control-section" aria-label={t('Map view')}><Typography.Text strong>{t('Map view')}</Typography.Text>{controls.view}</section>
      {section('paths','Paths & access',<>
        {controls.onParkingEnabled?<div className="map-tool-toggle"><Typography.Text>{t('Parking · Rockdev')}</Typography.Text><Switch size="small" aria-label={t('Show parking')} checked={!!controls.parkingEnabled} onChange={controls.onParkingEnabled}/></div>:null}
        {controls.onApproachesEnabled?<div className="map-tool-toggle"><Typography.Text>{t('Approach paths · Rockdev')}</Typography.Text><Switch size="small" aria-label={t('Show approach paths')} checked={!!controls.approachesEnabled} onChange={controls.onApproachesEnabled}/></div>:null}
        {controls.roadsAvailable?<div className="map-tool-toggle"><Typography.Text>{t('Roads · OpenStreetMap')}</Typography.Text><Switch size="small" aria-label={t('Show OSM roads')} checked={!!controls.roadsEnabled} onChange={value=>controls.onRoadsEnabled?.(value)}/></div>:null}
        {controls.trailsAvailable?<div className="map-tool-toggle"><Typography.Text>{t('Trails · OpenStreetMap')}</Typography.Text><Switch size="small" aria-label={t('Show OSM trails')} checked={controls.trailsEnabled} onChange={controls.onTrailsEnabled}/></div>:null}
        {controls.officialRoutes}
        {controls.trailsAvailable&&controls.onViaFerratasEnabled?<div className="map-tool-toggle"><Typography.Text>{t('Via ferrata · OpenStreetMap')}</Typography.Text><Switch size="small" aria-label={t('Show via ferratas')} checked={controls.viaFerratasEnabled===true} onChange={controls.onViaFerratasEnabled}/></div>:null}
      </>)}
      {section('environment','Environment',<>
        <div className="map-tool-toggle"><Typography.Text>{t('OSM labels')}</Typography.Text><Switch size="small" aria-label={t('Show OSM labels')} checked={controls.namesEnabled} onChange={controls.onNamesEnabled}/></div>
        {controls.poisAvailable?<div className="map-tool-toggle"><Typography.Text>{t('OSM points of interest')}</Typography.Text><Switch size="small" aria-label={t('Show OSM points of interest')} checked={controls.poisEnabled} onChange={controls.onPoisEnabled}/></div>:null}
        {controls.poisAvailable&&controls.onPoiCategoryChange?<div aria-label={t('POI categories')}>{POI_CATEGORIES.map(category=><label className="legend-filter-row" key={category.value}>
          <Checkbox aria-label={t(category.label)} checked={controls.poiCategories?.includes(category.value)??false} onChange={event=>controls.onPoiCategoryChange?.(category.value,event.target.checked)}/><span>{t(category.label)}</span></label>)}</div>:null}
        {controls.preferenceError?<p role="status">{controls.preferenceError}</p>:null}{controls.rasters}{controls.datasets}
      </>)}
      {controls.extensions}<Typography.Text type="secondary">{t('Which places appear is set in Filters.')}</Typography.Text></>:null}{controls.credits}
    </div>
  </ExplorerDisclosure>;
}
