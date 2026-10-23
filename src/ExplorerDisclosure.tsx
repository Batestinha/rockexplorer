import {useEffect,useRef,type ReactNode} from 'react';
import {useExplorerLanguage} from './ExplorerProvider.js';
export function ExplorerDisclosure({title,label,open,onOpenChange,children,className=''}:{title:string;label:string;open:boolean;onOpenChange:(open:boolean)=>void;children:ReactNode;className?:string}){
  const {t}=useExplorerLanguage(),ref=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{if(ref.current&&ref.current.open!==open)ref.current.open=open;},[open]);
  return <details ref={ref} className={`rockexplorer-disclosure ${className}`} aria-label={t(label)} open={open}
    onToggle={event=>{if(event.currentTarget.open!==open)onOpenChange(event.currentTarget.open);}}><summary>{t(title)}</summary>{children}</details>;
}
