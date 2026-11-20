import {PANEL_EXPAND_EVENT} from './ExplorerPanelHost.js';
import {useExplorerLanguage as useLanguage} from './ExplorerProvider.js';
import {createContext,useContext,useEffect,useLayoutEffect,useState,useRef,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Button,Typography} from 'antd';
import {X,Maximize2,Minimize2} from 'lucide-react';
import {recordPanelBackLabel,type RecordPanelBackTarget} from './panel-navigation.js';

/** Keep editor identity independent of the number of visible child places.
 * Space flattens fragments and keys unkeyed children by the flattened index. */
export function PlaceDetailContent({children}:{children:ReactNode}){
  return <div className="site-detail-stack" style={{display:'flex',flexDirection:'column',gap:16}}>{children}</div>;
}

/** Back for every panel when something sits beneath it in the panel stack; a panel's own Back takes precedence. A `target`
 * (the earlier record, the results, the list) is labelled by the shared rule (recordPanelBackLabel), translated here. */
export const PanelBackContext=createContext<{label?:string|undefined;target?:RecordPanelBackTarget|undefined;onBack:()=>void}|undefined>(undefined);

/** Someone typing keeps their caret: a panel opening or closing elsewhere never takes it. */
const NON_TEXT_INPUTS=new Set(['button','checkbox','color','file','image','radio','range','reset','submit']);
export function isTyping(active:Element|null=document.activeElement){
  if(!(active instanceof HTMLElement))return false;
  return active.isContentEditable||active.tagName==='TEXTAREA'||active.tagName==='SELECT'||(active.tagName==='INPUT'&&!NON_TEXT_INPUTS.has((active as HTMLInputElement).type));
}

/** One contextual surface alongside the persistent map; a bottom sheet on phones. */
export function WorkspacePanel({open,title,summary,onClose,onBack,backLabel,backTarget,compact=false,className='',children,scrollKey}:{
  open:boolean;title:ReactNode;summary?:ReactNode;onClose:()=>void;onBack?:(()=>void)|undefined;backLabel?:string|undefined;
  /** Where the panel's own Back leads, labelled by the shared rule; without onBack there is no Back. */
  backTarget?:RecordPanelBackTarget|undefined;compact?:boolean;className?:string;children:ReactNode;
  scrollKey?:string|undefined;
}) {
  const {t}=useLanguage();
  const [expanded,setExpanded]=useState(false);
  const [visited,setVisited]=useState(open);
  useEffect(()=>{if(open)setVisited(true);},[open]);
  const [target,setTarget]=useState<HTMLElement|null>(null);
  useEffect(()=>setTarget(document.getElementById('workspace-context')),[]);
  const panel=useRef<HTMLElement>(null);
  const heading=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(!open||!target||!heading.current||!panel.current)return;
    const element=panel.current,header=heading.current;
    // Titles, Back labels and translated controls can wrap. Tabs stick below
    // the actual heading rather than assuming a fixed header height.
    const measure=()=>element.style.setProperty('--explorer-panel-heading-height',`${header.getBoundingClientRect().height}px`);
    measure();const observer=new ResizeObserver(measure);observer.observe(header);
    return()=>observer.disconnect();
  },[open,target]);
  const scrollPositions=useRef(new Map<string,number>());
  useLayoutEffect(()=>{
    if(!open||!target||!scrollKey)return;
    const saved=scrollPositions.current.get(scrollKey)??0;
    let restoring=saved>0,frame=0;
    // Returning to a section can mount a short loading state before its photos.
    // Keep the position through late layout/scroll-anchor changes as well: an
    // earlier text block may already be tall enough before the photos arrive.
    const finish=()=>{restoring=false;observer.disconnect();clearTimeout(deadline);cancelAnimationFrame(frame);};
    const restore=()=>{if(restoring)target.scrollTop=saved;};
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(restore);};
    const observer=new ResizeObserver(schedule);
    const deadline=setTimeout(finish,5000);
    if(restoring&&panel.current)observer.observe(panel.current);
    // A deliberate scroll or focus action wins over pending restoration.
    const interrupt=()=>finish();
    for(const event of ['wheel','touchstart','pointerdown','keydown'])target.addEventListener(event,interrupt,{passive:true});
    target.scrollTop=saved;schedule();
    const remember=()=>{if(restoring)return;const positions=scrollPositions.current;positions.set(scrollKey,target.scrollTop);
      if(positions.size>200)positions.delete(positions.keys().next().value!);};
    target.addEventListener('scroll',remember,{passive:true});
    return()=>{finish();target.removeEventListener('scroll',remember);
      for(const event of ['wheel','touchstart','pointerdown','keydown'])target.removeEventListener(event,interrupt);};
  },[open,target,scrollKey]);
  const stacked=useContext(PanelBackContext);
  const targetLabel=(target:RecordPanelBackTarget|undefined)=>{const label=recordPanelBackLabel(target);return label?t(label.key,label.values):undefined;};
  const back=onBack??stacked?.onBack,label=backLabel??(onBack?targetLabel(backTarget):stacked?.label??targetLabel(stacked?.target));
  useEffect(()=>{
    if(!open||!target)return;
    const origin=document.activeElement instanceof HTMLElement?document.activeElement:null,scroll=target.scrollTop;
    if(!scrollKey)target.scrollTop=0;
    const frame=requestAnimationFrame(()=>{if(!isTyping())panel.current?.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true});});
    return()=>{cancelAnimationFrame(frame);target.scrollTop=scroll;if(origin?.isConnected&&!isTyping())origin.focus({preventScroll:true});};
  },[open,target]);
  return target&&(open||visited)?createPortal(<section ref={panel} className={`explorer-detail-panel ${className}${compact?' explorer-detail-panel--compact':''}`} hidden={!open} data-expanded={expanded}
    aria-label={typeof title==='string' ? title : t("Workspace details")}>
    <div ref={heading} className="explorer-panel-heading">
      <div className="explorer-panel-title"><Typography.Title level={4}>{title}</Typography.Title>{summary}</div>
      {/* A destination label needs its own row, independent of the title and icon controls. */}
      {back?<Button className="explorer-panel-back" title={label??t("Back")} onClick={back}><span>{label??t("Back")}</span></Button>:null}
      <div className="explorer-panel-heading-actions">
        <Button className="explorer-panel-expand" type="text" icon={expanded?<Minimize2 size={18}/>:<Maximize2 size={18}/>}
          aria-label={t(expanded?'Reduce workspace':'Expand workspace')} aria-pressed={expanded} onClick={()=>{setExpanded(value=>!value);target?.dispatchEvent(new CustomEvent(PANEL_EXPAND_EVENT,{detail:!expanded}));}}/>
        <Button type="text" icon={<X size={20}/>} aria-label={t("Close selection")} title={t("Close selection")} onClick={onClose}/>
      </div>
    </div>
    <div className="explorer-detail-content">{children}</div>
  </section>,target):null;
}
