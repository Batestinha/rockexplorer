import {Fragment,type ReactNode} from 'react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {descriptionGroups,hasDescriptionLabels,type DescriptionGroup} from './climbing/description-paragraphs.js';

/** A record's description with its labelled paragraphs ("History: …", "Access: …") under translated headings (e7 for the
 * user, 2026-11-22). The record's own unlabelled paragraph stays first, with no heading; an unlabelled text keeps its exact
 * layout. `paragraph` renders one paragraph's text (a climb row passes its problem mentions). */
export function RecordDescription({text,className,paragraph=value=>value,compact=false}:{text:string;className?:string|undefined;
  paragraph?:((value:string)=>ReactNode)|undefined;
  /** A row: the translated label leads its paragraph inline instead of standing as a heading. */compact?:boolean}){
  const {t}=useExplorerLanguage();
  if(!hasDescriptionLabels(text))return compact?<>{paragraph(text)}</>:<p className={className} style={{whiteSpace:'pre-wrap'}}>{paragraph(text)}</p>;
  const groups=descriptionGroups(text),body=(group:DescriptionGroup)=>group.paragraphs.map((value,i)=>
    <p key={i} className={className} style={{whiteSpace:'pre-wrap'}}>{compact&&group.label&&i===0?<><strong>{t(group.label)}</strong>{': '}</>:null}{paragraph(value)}</p>);
  return <div className="rockexplorer-record-description-sections">{groups.map((group,i)=><Fragment key={i}>
    {group.label&&!compact?<h5 className="rockexplorer-record-description-heading">{t(group.label)}</h5>:null}{body(group)}</Fragment>)}</div>;
}
