import { Accordion, ActionMenu, BodyParagraph, Button, Space, Tag } from "@topomare/ui";
import {ProblemDescription} from './ProblemDescription.js';
import {RecordDescription} from './RecordDescription.js';
import {RopedSymbol} from './RopedSymbol.js';
import type {ProtectionStyle} from './climbing/roped-model.js';
import type {ProblemReference} from './problem-reference-text.js';
import {useState,type ReactNode} from 'react';

import {ChevronRight,Mountain,EllipsisVertical} from 'lucide-react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {CharacteristicTags} from './CharacteristicTags.js';
import type {ComponentProps} from 'react';
import {RECORD_SECTION_KEYS,type RecordSection} from './climbing/record-sections.js';
import {MarkedCharacteristicTags,UnverifiedTag,unverifiedAccessibleName} from './UnverifiedPresentation.js';
import {fieldVerification,type Verification,type VerificationEntry} from './climbing/unverified.js';
import type {PendingClimbLine} from './climbing/line-presentation.js';
import {ClimbLinePending} from './ClimbLineStatus.js';
import {SourceAssessmentStatus} from './SourceAssessmentStatus.js';
import type {PendingSourceAssessment} from './climbing/source-assessment-presentation.js';
export function SectionNavigation({label,active,items,onChange}:{label:string;active:string;
 items:readonly {key:string;label:ReactNode}[];onChange:(key:string)=>void}){
 return <nav className="rockexplorer-sections" aria-label={label}>{items.map(item=><Button key={item.key} data-section={item.key} variant={active===item.key?'primary':'text'} aria-current={active===item.key?'page':undefined} onClick={()=>onChange(item.key)}>{item.label}</Button>)}</nav>;
}
export function PlaceBreadcrumb({ancestors,current,currentVerification,onSelect}:{ancestors:readonly {placeId:string;name:string;unverified?:VerificationEntry|undefined;placement?:VerificationEntry|undefined}[];
  current:string;currentVerification?:VerificationEntry|undefined;onSelect:(id:string)=>void}){
 const {t}=useExplorerLanguage();if(!ancestors.length)return null;
 return <nav className="rockexplorer-breadcrumb" aria-label={t('Place hierarchy')}><ol>{ancestors.map(a=><li key={a.placeId}>
  <Button variant="link" size="small" aria-label={unverifiedAccessibleName(unverifiedAccessibleName(a.name,a.unverified,t),a.placement,t)} onClick={()=>onSelect(a.placeId)}>{a.name}</Button>
  <UnverifiedTag entry={a.unverified} subject={t('Name')}/><UnverifiedTag entry={a.placement} subject={t('Physical cliff placement')}/><ChevronRight size={14} aria-hidden="true"/>
 </li>)}<li aria-current="page">{current}<UnverifiedTag entry={currentVerification} subject={t('Name')}/></li></ol></nav>;
}
/** One media surface in both apps. The available panel width, not the viewport,
 * determines the layout. Authoring capabilities occupy optional action slots. */
export function TopoCard({preview,original,problems,actions,status,attribution}:{preview:ReactNode;original?:ReactNode;problems?:ReactNode;actions?:ReactNode;status?:ReactNode;attribution?:ReactNode}){
 const {t}=useExplorerLanguage();
 return <article className="rockexplorer-topo-card"><div className="rockexplorer-topo-layout">
  <div className="rockexplorer-topo-preview">{preview}{attribution?<small>{attribution}</small>:null}
   {original?<details className="rockexplorer-topo-original"><summary>{t('Original topo')}</summary>{original}</details>:null}
   {actions?<div className="rockexplorer-topo-actions">{actions}</div>:null}</div>
  {problems||status?<div className="rockexplorer-topo-problems">{status}{problems}</div>:null}
 </div></article>;
}
export type ProblemMenuAction={key:string;label:string;icon?:ReactNode;disabled?:boolean;danger?:boolean;onSelect:()=>void};
export type ProblemDetailsProps={
 id?:string;name:string;number?:number|undefined;
 /** The guide's printed number, shown in place of the counted one. */
 label?:string|undefined;color?:string|undefined;grade?:string|null|undefined;description?:string|undefined;
 references?:readonly ProblemReference[]|undefined;onReference?:((id:string)=>void)|undefined;
 characteristics?:ComponentProps<typeof CharacteristicTags>['values'];badges?:ReactNode;actions?:ReactNode;notice?:ReactNode;onOpen?:(()=>void)|undefined;
 /** A roped climb's facts at a glance (ClimbRowFacts): protection, length, bolts, rope, gear, equipment condition. */
 facts?:ReactNode;
 menuActions?:readonly ProblemMenuAction[]|undefined;
 protectionStyle?:ProtectionStyle|undefined;linePendingReason?:string|undefined;sourceAssessments?:readonly PendingSourceAssessment[]|undefined;pendingLines?:readonly PendingClimbLine[]|undefined;verification?:Verification|undefined;
};
/** A grade is never part of a problem's name: it stands after the name as a small rounded chip (user, 11-09). The same
 * chip style marks other short states in the shared UI, such as background work. */
export function GradeChip({grade}:{grade:string}){
 const {t}=useExplorerLanguage();return <span className="rockexplorer-chip rockexplorer-grade-chip" title={t('Grade')} aria-label={t('Grade {grade}',{grade})}>{grade}</span>;
}
/** A problem listed with a topo. variantOfId names the main problem a variant (a sit or stand start, another finish)
 * belongs to: the viewer lists it right after that problem, and a variant with no line of its own says so. */
export type TopoProblemDetails=ProblemDetailsProps&{id:string;variantOfId?:string|null|undefined};
export function ProblemDetails({id,name,number,label,color,grade,description,characteristics,badges,actions,notice,onOpen,references,onReference,menuActions,protectionStyle,facts,linePendingReason,sourceAssessments,verification}:ProblemDetailsProps){
 const {t}=useExplorerLanguage(),marks={verification},nameMark=fieldVerification(marks,'name')??
   (name===label?fieldVerification(marks,'printedLabel'):undefined);
 const accessible=unverifiedAccessibleName(name,nameMark,t);
 return <section className="rockexplorer-problem" aria-label={accessible} data-problem-id={id} data-numbered={Boolean(label??number)}>
  <header>{label??number?<><span className="rockexplorer-route-number" style={{borderColor:color??'var(--rd-border)'}}>{label??number}</span>
    {label?<UnverifiedTag entry={fieldVerification(marks,'printedLabel')} subject={t('Printed number')}/>:null}</>:null}
   {protectionStyle!==undefined?<RopedSymbol protectionStyle={protectionStyle} size={32}/>:null}
   <div className="rockexplorer-problem-title">{onOpen?<Button variant="link" aria-label={accessible} onClick={onOpen}>{name}</Button>:<strong>{name}</strong>}
   <UnverifiedTag entry={nameMark} subject={t('Name')}/>{grade?<><GradeChip grade={grade}/><UnverifiedTag entry={fieldVerification(marks,'grade')} subject={t('Grade')}/></>:null}
   <ClimbLinePending reason={linePendingReason}/><SourceAssessmentStatus items={sourceAssessments}/><UnverifiedTag entry={fieldVerification(marks,'climb','rockId')} subject={t('Physical cliff placement')}/></div>
   {menuActions?.length?<ActionMenu activation="click" actions={menuActions.map(({onSelect,...item})=>({...item,onClick:onSelect}))}>
    <Button className="rockexplorer-problem-menu" variant="text" aria-label={t('Actions for {name}',{name:accessible})} icon={<EllipsisVertical size={18}/>} />
   </ActionMenu>:null}</header>
  {description!==undefined||characteristics!==undefined||badges||notice||actions||facts?<div className="rockexplorer-problem-body">
   {badges?<div className="rockexplorer-problem-badges">{badges}</div>:null}
   {description!==undefined?<><BodyParagraph className="rockexplorer-problem-description">{description?<RecordDescription compact text={description} paragraph={value=><ProblemDescription value={value} references={references} onReference={onReference}/>}/>:t('Not recorded')}</BodyParagraph>
    {description?<UnverifiedTag entry={fieldVerification(marks,'description')} subject={t('Description')}/>:null}</>:null}
   {facts}{characteristics!==undefined?<MarkedCharacteristicTags values={characteristics} verification={verification}/>:null}{notice}
   {actions?<div className="rockexplorer-problem-actions">{actions}</div>:null}
  </div>:null}
 </section>;
}

/** The record panel's section keys (record-sections.ts decides which a record shows, and in what order). */
export const PLACE_SECTION_KEYS=RECORD_SECTION_KEYS;
export type PlaceSection=RecordSection;
/** A remembered or linked section key without its record: the current keys pass, "media" is the topo section, and
 * "overview", "history" or anything unknown is undefined, meaning the record's first section (normalizeRecordSection). */
export function normalizePlaceSection(key:string|null|undefined):PlaceSection|undefined{
 return key==='media'?'climbing':PLACE_SECTION_KEYS.includes(key as PlaceSection)?key as PlaceSection:undefined;
}
/** The record's own sections (recordSections), every one directly available, including in narrow side panels. */
export function PlaceSections({kind,items,active,onChange,extra=[]}:{kind:string;items:readonly {key:string;label:ReactNode}[];active:string;onChange:(key:string)=>void;extra?:readonly {key:string;label:ReactNode}[]}){
 const {t}=useExplorerLanguage();
 return <div className="rockexplorer-place-sections" data-kind={kind}>
  <div className="rockexplorer-place-section-buttons"><SectionNavigation label={t('Place sections')} active={active} onChange={onChange} items={items}/></div>
  {extra.length?<div className="rockexplorer-section-actions">{extra.map(item=><Button key={item.key} onClick={()=>onChange(item.key)}>{item.label}</Button>)}</div>:null}
 </div>;
}
export function MediaGroups({groups,expanded=false}:{groups:readonly {id:string;name:string;count:number;content:ReactNode}[];expanded?:boolean}){
 const {t}=useExplorerLanguage();return <Accordion className="rockexplorer-media-groups" {...(expanded?{defaultActiveKey:groups.map(g=>g.id)}:{})} sections={groups.map(g=>({key:g.id,label:<Space wrap><Mountain size={17}/><span>{g.name}</span><Tag>{t('{count} photos',{count:g.count})}</Tag></Space>,children:g.content}))} />;
}

type ChildPlace={placeId:string;name:string;kind:string;
  /** A climb row's grade and whether anything places the child on the map (2.9.0: false reads "Por localizar"). */
  grade?:string|null|undefined;located?:boolean|undefined;
 /** The child's unverified readings: a marked name carries "Unverified" (2.6.0). */
 verification?:Verification|undefined;sourceAssessments?:readonly PendingSourceAssessment[]|undefined};
const childKinds=['REGION','AREA','SECTOR','SEARCH_AREA','BOULDER','CLIFF','CLIMBING_FACILITY','PROBLEM','ROUTE','PITCH'];
const childHeadings:Record<string,string>={REGION:'Regions',AREA:'Areas',SECTOR:'Sectors',SEARCH_AREA:'Scouting areas',BOULDER:'Boulders',CLIFF:'Cliffs',CLIMBING_FACILITY:'Climbing gyms',PROBLEM:'Problems',ROUTE:'Routes',PITCH:'Pitches'};
const childCollator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
export function PlaceChildList<T extends ChildPlace>({children,onSelect,onHighlight}:{children:readonly T[];onSelect:(id:string)=>void;onHighlight:(place:T|undefined)=>void}){
 const {t}=useExplorerLanguage(),[expanded,setExpanded]=useState<ReadonlySet<string>>(new Set());
 if(!children.length)return null;
 return <section className="rockexplorer-place-children" aria-label={t('Places inside')} onMouseLeave={()=>onHighlight(undefined)}>
  {childKinds.map(kind=>{const values=children.filter(c=>c.kind===kind).sort((a,b)=>childCollator.compare(a.name,b.name));if(!values.length)return null;
   const open=expanded.has(kind);return <div key={kind}><h5>{t(childHeadings[kind]!)} <Tag>{values.length}</Tag></h5><ul>
    {(open?values:values.slice(0,12)).map(child=><li key={child.placeId}><Button variant="link" onClick={()=>onSelect(child.placeId)} onMouseEnter={()=>onHighlight(child)} onFocus={()=>onHighlight(child)} onBlur={()=>onHighlight(undefined)}>{child.name}</Button>{child.grade?<><GradeChip grade={child.grade}/><UnverifiedTag entry={fieldVerification(child,'grade')} subject={t('Grade')}/></>:null}<UnverifiedTag entry={fieldVerification(child,'name')}/><SourceAssessmentStatus items={child.sourceAssessments}/>{child.located===false&&!child.sourceAssessments?.some(p=>p.element==='location')?<Tag className="rockexplorer-unlocated-tag">{t('Unlocated')}</Tag>:null}</li>)}
   </ul>{values.length>12?<Button size="small" variant="text" onClick={()=>setExpanded(current=>{const next=new Set(current);if(open)next.delete(kind);else next.add(kind);return next;})}>{open?t('Show fewer'):t('Show all {count}',{count:values.length})}</Button>:null}</div>;})}
 </section>;
}
