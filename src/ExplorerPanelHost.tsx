import {useEffect,useRef,useState,type ReactNode} from 'react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {MobilePanelResizeHandle} from './MobilePanelResizeHandle.js';
import type {SheetDetent} from './mobile-sheet.js';
export const PANEL_EXPAND_EVENT='rockexplorer:panel-expand';
export function ExplorerPanelHost({open,children,className='',detent,onDetentChange,onClose,canPeek=true,targetId='workspace-context'}:{
  open:boolean;children?:ReactNode;className?:string;detent?:SheetDetent;onDetentChange?:(detent:SheetDetent)=>void;onClose?:()=>void;canPeek?:boolean;targetId?:string;
}){
  const {t}=useExplorerLanguage(),host=useRef<HTMLElement>(null),[local,setLocal]=useState<SheetDetent>('intermediate');
  const current=detent??local,latest=useRef({onDetentChange,onClose});latest.current={onDetentChange,onClose};
  const change=(next:SheetDetent)=>{if(latest.current.onDetentChange)latest.current.onDetentChange(next);else if(next==='closed')latest.current.onClose?.();else setLocal(next);};
  useEffect(()=>{const element=host.current;if(!element)return;
    const resize=(event:Event)=>change((event as CustomEvent<boolean>).detail?'near-full':'intermediate');
    element.addEventListener(PANEL_EXPAND_EVENT,resize);return()=>element.removeEventListener(PANEL_EXPAND_EVENT,resize);
  },[]);
  return <aside ref={host} id={targetId} data-explorer-panel-host data-sheet-detent={current} className={`explorer-panel-host ${className}`} aria-label={t('Workspace context')} hidden={!open}>
    <MobilePanelResizeHandle detent={current} canPeek={canPeek} onDetentChange={change}/>{children}
  </aside>;
}
