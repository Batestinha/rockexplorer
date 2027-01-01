import type {LngLat, Map as LibreMap} from 'maplibre-gl';
import {markExplorerMilestone} from './performance.js';

type Frame = {width:number; height:number; pitch:number; corners:[LngLat,LngLat,LngLat]};
export type CompositionLabels = {loading:string; delayed:string; retry:string};
const defaultLabels:CompositionLabels = {
  loading:'Loading map…', delayed:'The map is taking longer than expected to load.', retry:'Retry',
};

/** Commit the selected basemap without waiting for independent detail layers,
 * discovery data or photographic underlays. Terrain remains required when it
 * changes the camera's projection. Capture only when a frame
 * becomes ready or at idle, never continuously while the camera moves.
 */
export function installMapComposition(map:LibreMap, {
  labels=defaultLabels, maximumWaitMs=15000,
}:{labels?:CompositionLabels; maximumWaitMs?:number} = {}):()=>void {
  const host=map.getContainer(), canvas=map.getCanvas(), surface=map.getCanvasContainer();
  const cover=document.createElement('div'), snapshot=document.createElement('canvas');
  const status=document.createElement('div'), message=document.createElement('span'), retry=document.createElement('button');
  const context=snapshot.getContext('2d');
  // Leave the native renderer usable if canvas composition is unsupported.
  if(!context)return ()=>{};
  cover.className='rockexplorer-map-composition';
  snapshot.className='rockexplorer-map-composition-frame';snapshot.setAttribute('aria-hidden','true');
  status.className='rockexplorer-map-composition-status';status.setAttribute('role','status');
  retry.type='button';retry.textContent=labels.retry;retry.hidden=true;
  status.append(message,retry);cover.append(snapshot,status);surface.append(cover);
  const previousBusy=host.getAttribute('aria-busy');
  let frame:Frame|undefined, pending=false, disposed=false, timer:ReturnType<typeof setTimeout>|undefined;
  let loadingHint:ReturnType<typeof setTimeout>|undefined;
  let sourcesDirty=true,sourceZoom=NaN,progressive=false,requiredSources:string[]=[];
  let readyFrame=false;
  let firstUsefulMap=false,lastSelectedLayers='';
  const dirty=()=>{sourcesDirty=true;};
  const frameReady=()=>{
    if(sourcesDirty||sourceZoom!==map.getZoom()){
      const style=map.getStyle();if(!style?.layers)return false;
      sourceZoom=map.getZoom();sourcesDirty=false;progressive=false;
      const required=new Set<string>(),basemap=new Set<string>();
      for(const layer of style.layers){
        if(!('source' in layer)||layer.layout?.visibility==='none'||sourceZoom<(layer.minzoom??0)||sourceZoom>=(layer.maxzoom??25))continue;
        if(layer.id.startsWith('rockdev-base:'))basemap.add(layer.source);
        if((layer.metadata as Record<string,unknown>|undefined)?.['rockexplorer:optional-underlay']===true)progressive=true;
        else required.add(layer.source);
      }
      // Catalog styles explicitly identify their selected basemap layers.
      // Independent GeoJSON, contours, trails and hillshade must not postpone
      // useful geography or freeze navigation while their data is refreshed.
      if(basemap.size){required.clear();for(const id of basemap)required.add(id);progressive=true;}
      const terrain=map.getTerrain();if(terrain)required.add(terrain.source);
      requiredSources=[...required];
    }
    return progressive&&requiredSources.length>0
      ?requiredSources.every(id=>Boolean(map.getSource(id))&&map.isSourceLoaded(id))
      :map.loaded();
  };

  const moveFrame=()=>{
    if(!frame)return;
    // Pan, zoom and rotation remain responsive while a flat map is loading.
    // A pitched/terrain view retains its last complete camera until ready.
    if(frame.pitch!==0||map.getPitch()!==0){snapshot.style.transform='none';return;}
    const [a,b,c]=frame.corners.map(corner=>map.project(corner)) as ReturnType<LibreMap['project']>[];
    if(!a||!b||!c)return;
    const matrix=[(b.x-a.x)/frame.width,(b.y-a.y)/frame.width,
      (c.x-a.x)/frame.height,(c.y-a.y)/frame.height,a.x,a.y];
    if(matrix.every(Number.isFinite))snapshot.style.transform=`matrix(${matrix.join(',')})`;
  };
  const begin=()=>{
    if(disposed||pending)return;
    pending=true;readyFrame=false;cover.hidden=false;cover.dataset.state='loading';
    message.textContent=labels.loading;retry.hidden=true;host.setAttribute('aria-busy','true');
    // On first entry there is no previous map underneath the controls.
    // Keep fast loads quiet and keep replacement styles on their last frame.
    cover.toggleAttribute('data-initial',!frame);
    if(!frame)loadingHint=setTimeout(()=>{cover.dataset.showLoading='true';},750);
    moveFrame();
    timer=setTimeout(()=>{
      if(disposed||!pending)return;
      cover.dataset.state='delayed';message.textContent=labels.delayed;retry.hidden=false;
      // This is a recoverable error state, not an endless loading spinner.
      host.setAttribute('aria-busy','false');
    },maximumWaitMs);
  };
  const capture=()=>{
    const width=canvas.clientWidth,height=canvas.clientHeight;
    if(!width||!height||!canvas.width||!canvas.height)return false;
    if(snapshot.width!==canvas.width)snapshot.width=canvas.width;
    if(snapshot.height!==canvas.height)snapshot.height=canvas.height;
    context.clearRect(0,0,snapshot.width,snapshot.height);
    context.drawImage(canvas,0,0);
    snapshot.style.width=`${width}px`;snapshot.style.height=`${height}px`;snapshot.style.transform='none';
    frame={width,height,pitch:map.getPitch(),corners:[map.unproject([0,0]),map.unproject([width,0]),map.unproject([0,height])]};
    return true;
  };
  const commit=()=>{
    if(!capture())return;
    clearTimeout(timer);clearTimeout(loadingHint);delete cover.dataset.showLoading;
    pending=false;cover.hidden=true;cover.dataset.state='ready';
    host.setAttribute('aria-busy','false');
    if(!firstUsefulMap){firstUsefulMap=true;markExplorerMilestone(host,'first-useful-map');}
  };
  const render=()=>{
    // Loading another viewport or updating GeoJSON is normal rendering, not a
    // new composition. Re-covering the canvas here caused flashing and ate
    // approach-editor clicks on every tile request.
    if(!pending)return;
    if(frameReady()){
      // Source completion can precede the first rendered tile frame. Request
      // one final paint before taking the retained snapshot; never retain the
      // initial clear canvas as the completed map. This adds no idle captures.
      if(readyFrame)commit();else {readyFrame=true;map.triggerRepaint();}
    }else readyFrame=false;
    if(pending)moveFrame();
  };
  const idle=()=>{
    if(!disposed&&firstUsefulMap&&map.loaded()){
      const selected=(map.getStyle()?.layers??[]).filter(layer=>layer.layout?.visibility!=='none').map(layer=>layer.id).join('\n');
      if(selected!==lastSelectedLayers){lastSelectedLayers=selected;markExplorerMilestone(host,'selected-layers-ready');}
    }
    // A stale idle notification must never expose the next style halfway through.
    // loaded() excludes hidden sources. areTilesLoaded() also counts hidden
    // in-flight requests and would trap users who switch a slow layer off.
    if(disposed||!pending||!map.loaded())return;
    // Commit only from render, after its final paint, not the same frame
    // that first reports source completion.
    map.triggerRepaint();
  };
  const retryLoad=(event:Event)=>{
    event.stopPropagation();
    clearTimeout(timer);clearTimeout(loadingHint);pending=false;begin();
    const style=map.getStyle();
    for(const [id,source] of Object.entries(style.sources)){
      if(['vector','raster','raster-dem'].includes(source.type)&&map.getSource(id))map.refreshTiles(id);
    }
    map.triggerRepaint();
  };
  retry.addEventListener('click',retryLoad);
  // Presentation must never intercept authoring input. MapLibre resolves hits
  // against its current sources; coordinate tools can work while tiles load.
  map.on('render',render);map.on('idle',idle);map.on('style.load',begin);map.on('styledata',dirty);
  begin();
  return ()=>{
    disposed=true;clearTimeout(timer);clearTimeout(loadingHint);
    map.off('render',render);map.off('idle',idle);map.off('style.load',begin);map.off('styledata',dirty);
    retry.removeEventListener('click',retryLoad);cover.remove();snapshot.width=0;snapshot.height=0;
    if(previousBusy===null)host.removeAttribute('aria-busy');else host.setAttribute('aria-busy',previousBusy);
  };
}
