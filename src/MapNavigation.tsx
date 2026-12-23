import {useEffect,useRef,useState} from 'react';
import {Button,Card} from '@topomare/ui';
import type {Map as LibreMap} from 'maplibre-gl';
import {useExplorerLanguage} from './ExplorerProvider.js';

/** MapLibre provides the icon artwork. Render the controls in the same kit as the toolbar. */
export function MapNavigation({map}:{map:LibreMap}){
  const {t}=useExplorerLanguage();
  const needle=useRef<HTMLSpanElement>(null);
  const [zoom,setZoom]=useState(map.getZoom());
  const drag=useRef<{x:number;bearing:number;moved:boolean}|undefined>(undefined);
  useEffect(()=>{
    const rotate=()=>{if(needle.current)needle.current.style.transform='rotate('+(-map.getBearing())+'deg)';};
    const update=()=>setZoom(map.getZoom());
    rotate();
    map.on('rotate',rotate);
    map.on('zoom',update);
    return ()=>{map.off('rotate',rotate);map.off('zoom',update);};
  },[map]);
  return <Card variant="filled" className="map-navigation maplibregl-ctrl" bodyStyle={{padding:0}}>
    {(['in','out'] as const).map(direction=>{
      const plus=direction==='in',label=t(plus?'Zoom in':'Zoom out');
      return <Button flat key={direction} className={'maplibregl-ctrl-zoom-'+direction} aria-label={label} title={label}
        disabled={plus?zoom>=map.getMaxZoom():zoom<=map.getMinZoom()}
        onClick={()=>plus?map.zoomIn():map.zoomOut()} icon={<span aria-hidden="true" className="maplibregl-ctrl-icon"/>}/>;
    })}
    <Button flat className="maplibregl-ctrl-compass" aria-label={t('Reset bearing to north')} title={t('Reset bearing to north')}
      onPointerDown={event=>{
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current={x:event.clientX,bearing:map.getBearing(),moved:false};
      }}
      onPointerMove={event=>{
        if(!drag.current||!event.currentTarget.hasPointerCapture(event.pointerId))return;
        const dx=event.clientX-drag.current.x;
        if(Math.abs(dx)>3)drag.current.moved=true;
        if(drag.current.moved)map.setBearing(drag.current.bearing+dx);
      }}
      onClick={event=>{if(!event.detail||!drag.current?.moved)map.resetNorth();drag.current=undefined;}}
      icon={<span ref={needle} aria-hidden="true" className="maplibregl-ctrl-icon"/>}/>
  </Card>;
}
