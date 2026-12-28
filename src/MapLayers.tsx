import {Accordion, BodyText, Switch} from '@topomare/ui';
import {useState,type ReactNode} from 'react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {ExplorerDisclosure} from './ExplorerDisclosure.js';

/** Presentation and configurable overlays only. Simple visibility belongs to MapLegend. */
export interface MapLayerControls {
  open:boolean;onOpenChange:(open:boolean)=>void;view:ReactNode;
  namesEnabled:boolean;onNamesEnabled:(visible:boolean)=>void;
  preferenceError?:string|undefined;
  rasters:ReactNode;datasets?:ReactNode;extensions?:ReactNode;credits?:ReactNode;
}
export function MapLayers({controls}:{controls:MapLayerControls}){
  const {t}=useExplorerLanguage();
  const [expanded,setExpanded]=useState(()=>{
    try{return JSON.parse(sessionStorage.getItem('rockexplorer-layer-sections-v1')??'null')?.environment===true;}
    catch{return false;}
  });
  return <ExplorerDisclosure className="rockdev-map-legend" title="Map settings" label="Map settings" open={controls.open} onOpenChange={controls.onOpenChange}>
    <div className="map-legend-content">
      {controls.open?<>
        <section className="legend-control-section" aria-label={t('Map view')}>
          <BodyText strong>{t('Map view')}</BodyText>{controls.view}
          <div className="map-tool-toggle"><BodyText>{t('OSM labels')}</BodyText>
            <Switch size="small" aria-label={t('Show OSM labels')} checked={controls.namesEnabled} onChange={controls.onNamesEnabled}/>
          </div>
        </section>
        {controls.preferenceError?<p role="status">{controls.preferenceError}</p>:null}
        {controls.rasters||controls.datasets?<Accordion flat size="small" data-map-control-section="overlays"
          value={expanded?['overlays']:[]} onValueChange={keys=>{
            const environment=keys.includes('overlays');
            setExpanded(environment);
            try{sessionStorage.setItem('rockexplorer-layer-sections-v1',JSON.stringify({environment}));}catch{/* Optional. */}
          }} sections={[{key:'overlays',label:t('Overlays'),children:<div className="legend-control-group">
            {controls.rasters}{controls.datasets}
          </div>}]}/>:null}
        {controls.extensions}
      </>:null}
      {controls.credits}
    </div>
  </ExplorerDisclosure>;
}
