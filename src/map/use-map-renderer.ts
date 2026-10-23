import {useEffect,useLayoutEffect,useRef,type RefObject} from 'react';
import maplibregl,{type Map as LibreMap,type MapOptions,type ControlPosition} from 'maplibre-gl';
import {installMapComposition,type CompositionLabels} from './map-composition.js';
import {installMapHealth} from './map-health.js';
import {useExplorerLanguage} from '../ExplorerProvider.js';
import {explorerTileProtocol} from './tile-presentation.js';
let tileProtocolInstalled=false;
export type MapAttachment={options:Omit<MapOptions,'container'>;attach?:(map:LibreMap)=>void|(()=>void)};
/** One renderer lifecycle for both applications, with application tools attached as extensions. */
export function useMapRenderer({container,map,active=true,identity='',prepare,onError,navigationPosition='top-left',compositionLabels}:{
  container:RefObject<HTMLDivElement|null>;map:RefObject<LibreMap|null>;active?:boolean|undefined;identity?:string|undefined;
  prepare:()=>MapAttachment;onError?:(error:unknown)=>void;navigationPosition?:ControlPosition|false|undefined;
  compositionLabels?:CompositionLabels|undefined;
}){
  const {t}=useExplorerLanguage();
  const latest=useRef({prepare,onError,navigationPosition,compositionLabels});
  useLayoutEffect(()=>{latest.current={prepare,onError,navigationPosition,compositionLabels};});
  useEffect(()=>{
    if(!active||!container.current)return;
    let instance:LibreMap|undefined,detach:void|(()=>void),releaseComposition:(()=>void)|undefined,releaseHealth:(()=>void)|undefined,observer:ResizeObserver|undefined;
    const dispose=()=>{
      observer?.disconnect();
      releaseComposition?.();
      releaseHealth?.();
      try{detach?.();}finally{instance?.remove();if(map.current===instance)map.current=null;}
    };
    try{
      if(!tileProtocolInstalled){maplibregl.addProtocol('rockexplorer-tile',explorerTileProtocol);tileProtocolInstalled=true;}
      const attachment=latest.current.prepare();
      instance=new maplibregl.Map({fadeDuration:0,...attachment.options,container:container.current});map.current=instance;
      if(latest.current.navigationPosition)instance.addControl(new maplibregl.NavigationControl({showCompass:true}),latest.current.navigationPosition);
      detach=attachment.attach?.(instance);
      releaseHealth=installMapHealth(instance,t);
      releaseComposition=installMapComposition(instance,latest.current.compositionLabels?{labels:latest.current.compositionLabels}:{});
      const current=instance;
      let width=container.current.clientWidth,height=container.current.clientHeight;
      observer=new ResizeObserver(entries=>{for(const entry of entries){const next=entry.contentRect;
        if(next.width>0&&next.height>0&&(next.width!==width||next.height!==height)){
          width=next.width;height=next.height;current.resize();
        }
      }});
      observer.observe(container.current);
    }catch(error){dispose();if(latest.current.onError)latest.current.onError(error);else throw error;return;}
    return dispose;
  },[active,identity,container,map]);
}
