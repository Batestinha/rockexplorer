import {Fragment} from 'react';
import {Button} from 'antd';
import {displayProblemReferences,type ProblemReference} from './problem-reference-text.js';
import {useExplorerLanguage} from './ExplorerProvider.js';

export function ProblemDescription({value,references=[],onReference}:{value:string;references?:readonly ProblemReference[]|undefined;onReference?:((id:string)=>void)|undefined}){
  const {t}=useExplorerLanguage(),display=displayProblemReferences(value,references,t('Unavailable problem'));
  let cursor=0;
  const parts=display.mentions.map(mention=>{const text=display.text.slice(cursor,mention.start);cursor=mention.end;
    const label=display.text.slice(mention.start,mention.end),available=references.some(reference=>reference.id===mention.id);
    return <Fragment key={mention.start}>{text}{available&&onReference?<Button className="rockexplorer-problem-reference" type="link" onClick={()=>onReference(mention.id)}>{label}</Button>:
      <span className="rockexplorer-problem-reference">{label}</span>}</Fragment>;});
  return <>{parts}{display.text.slice(cursor)}</>;
}
