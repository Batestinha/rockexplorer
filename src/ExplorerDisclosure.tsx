import {Button, Card} from '@topomare/ui';
import {useEffect,useId,useRef,type ReactNode} from 'react';
import {useExplorerLanguage} from './ExplorerProvider.js';
export function ExplorerDisclosure({title,label,open,onOpenChange,children,className=''}:{title:string;label:string;open:boolean;onOpenChange:(open:boolean)=>void;children:ReactNode;className?:string}){
  const {t,kitControls}=useExplorerLanguage(),id=useId(),ref=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{if(ref.current&&ref.current.open!==open)ref.current.open=open;},[open]);
  if(kitControls)return <>
    <Button className={className} aria-label={t(label)} aria-expanded={open} aria-controls={open?id:undefined}
      variant={open?'primary':'default'} onClick={()=>onOpenChange(!open)}>{t(title)}</Button>
    {open?<Card className="map-options" role="region" aria-label={t(title)} id={id} variant="filled" bodyStyle={{padding:0}}
      onKeyDown={event=>{if(event.key==='Escape')onOpenChange(false);}}>{children}</Card>:null}
  </>;
  return <details ref={ref} className={`rockexplorer-disclosure ${className}`} aria-label={t(label)} open={open}
    onToggle={event=>{if(event.currentTarget.open!==open)onOpenChange(event.currentTarget.open);}}><summary>{t(title)}</summary>{children}</details>;
}
