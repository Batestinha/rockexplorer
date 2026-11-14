import {theme} from 'antd';
import {Info} from 'lucide-react';
import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {useExplorerLanguage} from './ExplorerProvider.js';

/** Short, non-interactive help. Portaled outside the scroll panel; works with hover, focus and tap. */
export function LegendHelp({label,children}:{label:string;children:string}){
  const {t}=useExplorerLanguage(),{token}=theme.useToken(),id=useId();
  const [open,setOpen]=useState(false),[position,setPosition]=useState<{left:number;top:number}>();
  const button=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null);
  const pinned=useRef(false),touch=useRef(false),hovered=useRef(false),dismissed=useRef(false);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const cancel=()=>{clearTimeout(timer.current);timer.current=undefined;};
  const show=()=>{cancel();dismissed.current=false;setOpen(true);};
  const close=()=>{cancel();pinned.current=false;dismissed.current=true;setOpen(false);};
  const leave=()=>{cancel();timer.current=setTimeout(()=>{
    if(!pinned.current&&!hovered.current&&document.activeElement!==button.current)setOpen(false);
  },120);};
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  useLayoutEffect(()=>{
    if(!open)return;
    const place=()=>{
      if(!button.current||!popup.current)return;
      const anchor=button.current.getBoundingClientRect(),box=popup.current.getBoundingClientRect(),gap=8;
      setPosition({left:Math.max(gap,Math.min(anchor.left+anchor.width/2-box.width/2,innerWidth-box.width-gap)),
        top:Math.max(gap,anchor.top>=box.height+gap?anchor.top-box.height-gap:Math.min(anchor.bottom+gap,innerHeight-box.height-gap))});
    };
    place();window.addEventListener('resize',place);window.addEventListener('scroll',place,true);
    return ()=>{window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);};
  },[open,children]);
  useEffect(()=>{
    if(!open)return;
    const outside=(event:PointerEvent)=>{if(!button.current?.contains(event.target as Node)&&!popup.current?.contains(event.target as Node))close();};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape,true);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape,true);};
  },[open]);
  return <>
    <button ref={button} type="button" className="legend-help" aria-label={t('Help: {topic}',{topic:label})}
      aria-expanded={open} aria-describedby={open?id:undefined}
      onPointerDown={event=>{touch.current=event.pointerType==='touch';event.stopPropagation();}}
      onPointerEnter={event=>{if(event.pointerType!=='touch'){hovered.current=true;show();}}}
      onPointerLeave={()=>{hovered.current=false;leave();}}
      onFocus={()=>{if(!touch.current)show();}}
      onBlur={()=>{touch.current=false;pinned.current=false;leave();}}
      onKeyDown={event=>{if(event.key===' '||event.key==='Enter')event.stopPropagation();}}
      onClick={event=>{event.preventDefault();event.stopPropagation();if(pinned.current){close();}else{pinned.current=true;show();}}}>
      <Info size={16} aria-hidden="true"/>
    </button>
    {open?createPortal(<div ref={popup} id={id} role="tooltip" className="legend-help-popup"
      style={{...position,visibility:position?'visible':'hidden',background:token.colorBgElevated,color:token.colorText,borderColor:token.colorBorder,boxShadow:token.boxShadowSecondary}}
      onPointerEnter={()=>{hovered.current=true;cancel();}}
      onPointerLeave={()=>{hovered.current=false;if(!dismissed.current)leave();}}
      onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}>{children}</div>,document.body):null}
  </>;
}
