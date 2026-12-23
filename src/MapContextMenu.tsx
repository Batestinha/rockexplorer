import {Button,Card,Input} from '@topomare/ui';
import {useExplorerLanguage as useLanguage} from './ExplorerProvider.js';
import {useLayoutEffect,useRef,useState} from 'react';
export interface MapContextPoint {coordinate:[number,number];x:number;y:number}
export function MapContextMenu({point,onClose,actions}:{point:MapContextPoint;onClose:()=>void;actions:{label:string;run:()=>void;disabled?:boolean;reason?:string}[]}) {
  const {t}=useLanguage();
  const [copied,setCopied]=useState(false),[fallback,setFallback]=useState(false);
  const ref=useRef<HTMLDivElement>(null),[position,setPosition]=useState({left:point.x,top:point.y});
  useLayoutEffect(()=>{
    setCopied(false);setFallback(false);
    const menu=ref.current!,previous=document.activeElement;
    const place=()=>{
      const rect=menu.getBoundingClientRect();
      const left=Math.max(8,Math.min(point.x,window.innerWidth-rect.width-8));
      const top=Math.max(8,Math.min(point.y,window.innerHeight-rect.height-8));
      setPosition(current=>current.left===left&&current.top===top?current:{left,top});
    };
    place();
    const resize=new ResizeObserver(place);
    resize.observe(menu);
    // Moving keyboard focus must not scroll the workspace and immediately trip
    // our scroll-to-dismiss listener, particularly after returning from an editor.
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true});
    const dismiss=(e:PointerEvent)=>{if(!menu.contains(e.target as Node))onClose();};
    const close=()=>onClose();
    document.addEventListener('pointerdown',dismiss);window.addEventListener('resize',close);window.addEventListener('scroll',close,true);
    return()=>{resize.disconnect();document.removeEventListener('pointerdown',dismiss);window.removeEventListener('resize',close);window.removeEventListener('scroll',close,true);
      if(menu.contains(document.activeElement)&&previous instanceof HTMLElement)previous.focus({preventScroll:true});};
  },[point,onClose]);
  return <div ref={ref} className="map-context-menu" role="menu" aria-label={t("Actions at map coordinates")} style={position}
    onContextMenu={e=>e.preventDefault()} onKeyDown={e=>{
      if(e.key==='Escape'){e.preventDefault();onClose();return;}
      if(!['Tab','ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();
      const items=[...ref.current!.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input[readonly]')],at=items.indexOf(document.activeElement as HTMLElement);
      const forward=e.key==='ArrowDown'||(e.key==='Tab'&&!e.shiftKey);
      items[e.key==='Home'?0:e.key==='End'?items.length-1:(at+(forward?1:-1)+items.length)%items.length]?.focus();
    }}>
    <Card bodyStyle={{padding:0}} variant="filled">
    <Button flat role="menuitem" className="map-context-coordinate" onClick={()=>{
      const value=`${point.coordinate[1].toFixed(6)}, ${point.coordinate[0].toFixed(6)}`;
      void Promise.resolve().then(()=>navigator.clipboard.writeText(value)).then(()=>setCopied(true)).catch(()=>setFallback(true));
    }}>{point.coordinate[1].toFixed(6)}, {point.coordinate[0].toFixed(6)}{copied?` · ${t('Copied')}`:''}</Button>
    {fallback?<Input aria-label={t('Coordinates to copy')} readOnly value={`${point.coordinate[1].toFixed(6)}, ${point.coordinate[0].toFixed(6)}`} onFocus={e=>e.currentTarget.select()} autoFocus/>:null}

    {actions.map(action=><Button flat role="menuitem" key={action.label} disabled={action.disabled} title={action.disabled?action.reason:undefined} onClick={()=>{onClose();action.run();}}>{action.label}{action.disabled&&action.reason?<small>{action.reason}</small>:null}</Button>)}
    </Card>
  </div>;
}

