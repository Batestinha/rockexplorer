import {Alert,Button,Checkbox,Slider,Space,Switch,Typography} from 'antd';
import type {ThematicLayer,ThematicLayerState} from './map/thematic-types.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {landOverlayDefinition} from './map/land-overlays.js';
import {RockTypeTree} from './RockTypeTree.js';
export interface ThematicControlsModel {layers:readonly ThematicLayer[];states:readonly ThematicLayerState[];change:(state:ThematicLayerState)=>void;statuses:Record<string,string>;filteredEmpty:Record<string,boolean>;rockTypes:{selection:readonly string[];setSelection:(selection:string[])=>void};retry:()=>void;setCategories:(layer:ThematicLayer,values:string[])=>void;categories:(layer:ThematicLayer)=>readonly string[];availableCategories:(layer:ThematicLayer)=>Set<string>;limited:boolean;error?:string|undefined;
  /** Datasets chosen for the ICNF overlay. Without it, datasets remain separate advanced layers. */
  icnfDatasets?:{selected:readonly string[];set:(keys:string[])=>void}|undefined;
  /** Rock types filter the geological map instead of drawing their own layer. */
  rockTypesOnGeologicalMap?:boolean|undefined;}
const availableMapOverlays=(layers:readonly ThematicLayer[])=>layers.filter(l=>l.tiles&&l.snapshotId&&l.featureCount>0&&['READY','STALE'].includes(l.status));
export function ThematicLayersPanel({model,online,canAdmin}:{model:ThematicControlsModel;online:boolean;canAdmin:boolean}){
  const {t}=useExplorerLanguage(),tm=t,available=availableMapOverlays(model.layers),datasets=available.filter(l=>l.key.startsWith('icnf.')&&l.key!=='icnf.composite');
  const render=(layers:typeof model.layers)=>{
    return <>{layers.map(layer=>{const state=model.states.find(s=>s.id===layer.id)!,land=landOverlayDefinition(layer.key);return <div key={layer.id} className="thematic-layer-row">
      <div className="map-tool-toggle"><Typography.Text strong>{t(layer.title)}</Typography.Text>
        <Switch size="small" aria-label={t('Show {layer}',{layer:t(layer.title)})} checked={state.visible} disabled={!layer.tiles} onChange={visible=>model.change({...state,visible})}/></div>
      {state.visible?<Slider aria-label={t('Fill opacity')} min={0} max={1} step={.05} value={state.opacity} onChange={opacity=>model.change({...state,opacity})}/>:null}
      {/* One reserved line: a status appearing above a list would move every checkbox under the pointer. */}
      {state.visible?(()=>{const status=t(model.statuses[layer.id]==='ZOOM_IN'?'Zoom in to see parcels.':model.statuses[layer.id]==='LOADING'?'Loading map layer…':model.filteredEmpty[layer.id]?'No selected categories in this area.':model.statuses[layer.id]==='EMPTY'?(land?.key==='land.ownership'?'No ownership evidence in this area. Ownership remains unknown.':'No mapped data in this area.'):'');
        return <p role="status" className="thematic-status" title={status||undefined}>{status}</p>;})():null}
      {state.visible&&model.statuses[layer.id]==='ERROR'?<p role="alert">{t('Map layer could not load.')}
        <Button size="small" onClick={model.retry}>{t('Retry')}</Button></p>:null}
      {state.visible&&layer.key==='icnf.composite'&&model.icnfDatasets&&datasets.length?<details className="icnf-datasets"><summary>{t('Datasets')} · {model.icnfDatasets.selected.length}/{datasets.length}</summary>
        <Space><Button size="small" onClick={()=>model.icnfDatasets!.set(datasets.map(d=>d.key))}>{t('All')}</Button><Button size="small" onClick={()=>model.icnfDatasets!.set([])}>{t('None')}</Button></Space>
        <div className="icnf-dataset-list">{datasets.map(d=><div key={d.id}><Checkbox checked={model.icnfDatasets!.selected.includes(d.key)} onChange={e=>model.icnfDatasets!.set(e.target.checked?[...model.icnfDatasets!.selected,d.key]:model.icnfDatasets!.selected.filter(k=>k!==d.key))}>{t(d.title)}</Checkbox></div>)}</div>
        {!model.icnfDatasets.selected.length?<small>{t('No datasets selected.')}</small>:null}
      </details>:null}
      {state.visible?<details><summary>{t(land?'Legend & source':'Source details')}</summary><Space direction="vertical">
        {layer.key==='geology.rock-types'?<RockTypeTree selection={model.rockTypes.selection} onChange={model.rockTypes.setSelection}/>:null}
        {land?<><Space><Button size="small" onClick={()=>model.setCategories(layer,Object.keys(land.colors))}>{t('All')}</Button>
          <Button size="small" onClick={()=>model.setCategories(layer,[])}>{t('None')}</Button></Space>
          <div className="land-overlay-legend">{Object.entries(land.colors).filter(([key])=>key!=='UNKNOWN'||model.availableCategories(layer).has('UNKNOWN')||land.key==='land.ownership').map(([key,color])=><Checkbox key={key}
            checked={model.categories(layer).includes(key)} onChange={e=>model.setCategories(layer,e.target.checked?[...model.categories(layer),key]:model.categories(layer).filter(k=>k!==key))}>
            <i aria-hidden="true" style={{background:color}}/>{t((land.labels as Record<string,string>)[key]??key)}</Checkbox>)}</div>
          <small>{t(land.key==='land.ownership'?'Colours show selected ownership evidence. Hidden or uncoloured areas do not establish ownership or access permission.':'COS land use and cover. Open coordinate details for the full classification.')}</small></>:null}
        {layer.sourceUrl?<a href={layer.sourceUrl} target="_blank" rel="noreferrer">{t('Source')}</a>:null}{layer.metadataUrl?<a href={layer.metadataUrl} target="_blank" rel="noreferrer">{t('Metadata')}</a>:null}
        <small>{layer.attribution}</small><small>{layer.license}</small>
        {layer.acquiredAt?<small>{t('Downloaded')}: {layer.acquiredAt.slice(0,10)}</small>:null}
        <small>{t('Source date')}: {layer.sourceDate??t('Not reported')}</small>
      </Space></details>:null}
    </div>;})}</>;
  };
  return <div className="thematic-layer-panel">
    {!available.length?<p>{t('No map overlays are available.')}</p>:null}
    {canAdmin&&!available.length?<small>{t('Configure sources in Administration → Datasets.')}</small>:null}
    {render(available.filter(l=>l.key==='icnf.composite'))}
    {render(available.filter(l=>!l.key.startsWith('icnf.')&&!(model.rockTypesOnGeologicalMap&&l.key==='geology.rock-types')))}
    {!model.icnfDatasets&&datasets.length?<details><summary>{t('Advanced · individual datasets')}</summary>{render(datasets)}</details>:null}
    {model.limited?<Alert type="info" message={t('Some layers are using a simpler complete overview.')}/>:null}
    {model.error?<Alert type="error" message={tm(model.error)}/>:null}
  </div>;
}
