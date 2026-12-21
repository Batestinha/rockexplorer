import { Button } from "@topomare/ui";
import {Fragment} from 'react';

import {displayProblemReferences,type ProblemReference} from './problem-reference-text.js';
import {useExplorerLanguage} from './ExplorerProvider.js';

/** Locate the shared problem row without opening the app's editing workflow. */
export function focusProblemRow(id:string,root:ParentNode=document):boolean{
  const row=[...root.querySelectorAll<HTMLElement>('.rockexplorer-problem[data-problem-id]')].find(e=>e.dataset.problemId===id);
  if(!row)return false;
  row.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  row.tabIndex=-1;row.focus({preventScroll:true});
  row.getAnimations().forEach(animation=>animation.cancel());
  row.animate([{backgroundColor:'var(--rd-accent, #80c9a7)',outline:'2px solid var(--rd-accent, #80c9a7)'},{backgroundColor:'transparent',outline:'2px solid transparent'}],{duration:1800,easing:'ease-out'});
  return true;
}
export function ProblemDescription({value,references=[],onReference}:{value:string;references?:readonly ProblemReference[]|undefined;onReference?:((id:string)=>void)|undefined}){
  const {t}=useExplorerLanguage(),display=displayProblemReferences(value,references,t('Unavailable problem'));
  let cursor=0;
  const parts=display.mentions.map(mention=>{const text=display.text.slice(cursor,mention.start);cursor=mention.end;
    const label=display.text.slice(mention.start,mention.end),available=references.some(reference=>reference.id===mention.id);
    return <Fragment key={mention.start}>{text}{available?<Button className="rockexplorer-problem-reference" variant="link" onClick={event=>{const root=event.currentTarget.closest('.explorer-panel-host')??document;if(!focusProblemRow(mention.id,root))onReference?.(mention.id);}}>{label}</Button>:
      <span className="rockexplorer-problem-reference">{label}</span>}</Fragment>;});
  return <>{parts}{display.text.slice(cursor)}</>;
}
