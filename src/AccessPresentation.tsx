import { ActionMenu, Button, Tag } from "@topomare/ui";
import {ObsoleteNotice} from './ObsoleteNotice.js';
import type {Obsolete} from './climbing/model.js';
import type {ReactNode} from 'react';

import {EllipsisVertical,Navigation} from 'lucide-react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import type {ProblemMenuAction} from './PlacePresentation.js';
import type {UnmappedAccess} from './climbing/access-notes.js';
import {approachDisplayName} from './climbing/approach-name.js';

/** Written access is useful even before a location or path has been surveyed. */
export function UnmappedAccessCards({access}:{access:UnmappedAccess}){
 const {t}=useExplorerLanguage();
 return <>
  {access.approaches.map(approach=><AccessCard key={approach.id} id={`access-path-${approach.id}`} kind="approach" name={approach.name}
    parkingName={access.parkings.find(p=>p.id===approach.parkingId)?.name}
    obsolete={approach.obsolete} sources={approach.sources}>
    <Tag>{t('Route not mapped')}</Tag>
    {approach.notes?<p style={{whiteSpace:'pre-wrap'}}>{approach.notes}</p>:null}
    {approach.estimate?.minutes!=null?<p>{t('Source estimate')}: {approach.estimate.minutes} min</p>:null}
    {approach.estimate?.metres!=null?<p>{t('Source estimate')}: {approach.estimate.metres} m</p>:null}
    {approach.parkingId?<p>{t('Parking')}: {access.parkings.find(p=>p.id===approach.parkingId)?.name??t('See parking details')}</p>:null}
  </AccessCard>)}
  {access.parkings.map(parking=><AccessCard key={parking.id} id={`access-parking-${parking.id}`} kind="parking" name={parking.name}
    obsolete={parking.obsolete} sources={parking.sources}>
    <Tag>{t('Location not mapped')}</Tag>{parking.notes?<p style={{whiteSpace:'pre-wrap'}}>{parking.notes}</p>:null}
  </AccessCard>)}
 </>;
}

/** Shared parking and approach surface; adapters provide data and permitted actions. */
export function AccessCard({id,name:recordName,kind,parkingName,rocks,children,actions,onOpen,onRoute,obsolete,sources,preferred,border}:{id?:string;name:string;kind:'parking'|'approach'|'unassigned';
 /** 2.10.0: the rocks an approach reaches (its rockIds' names): the card reads "Para: Baieta". */
 rocks?:readonly string[]|undefined;
 /** An approach's start parking: an approach without a name of its own reads "Approach from <parking>" (2.8.2). */
 parkingName?:string|null|undefined;
 children?:ReactNode;actions?:readonly ProblemMenuAction[];onOpen?:()=>void;onRoute?:()=>void;
 /** The record's obsolete mark and its sources: the card then opens with "Obsolete: awaiting an update from <source>". */
 obsolete?:Obsolete|undefined;sources?:readonly {sourceId:string;title?:string|null|undefined}[]|undefined;
 /** shownPreferred(record): the sector's preferred approach, drawn orange on the map, is tagged here too. Never with obsolete. */
 preferred?:boolean|undefined;
 /** The owner's stored end, when it is not on the border (2.4.6): the card says so, the producer has the finding. */
 border?:{outcome:'UNREACHED';gapMetres:number|null}|{outcome:'STARTS_INSIDE'}|undefined}){
 const {t}=useExplorerLanguage(),isPreferred=preferred===true&&!obsolete&&kind==='approach';
 const name=kind==='approach'?approachDisplayName(recordName,parkingName,t):recordName;
 return <article id={id} className={`rockexplorer-access-card rockexplorer-access-card--${kind}${isPreferred?' rockexplorer-access-card--preferred':''}`} aria-label={name}
  data-obsolete={obsolete?'true':undefined} data-preferred={isPreferred?'true':undefined}>
  <header>{onOpen?<Button variant="link" onClick={onOpen}>{name}</Button>:<strong>{name}</strong>}
   {isPreferred?<Tag className="rockexplorer-access-preferred-tag">{t('Preferred approach')}</Tag>:null}
   {kind==='approach'&&rocks?.length?<Tag className="rockexplorer-access-rocks-tag">{t('Leads to: {rocks}',{rocks:rocks.join(', ')})}</Tag>:null}
   {actions?.length?<ActionMenu activation="click" actions={actions.map(({onSelect,...item})=>({...item,onClick:onSelect}))}>
    <Button variant="text" aria-label={t('Actions for {name}',{name})} icon={<EllipsisVertical size={18}/>} />
   </ActionMenu>:null}</header>
  {onRoute?<Button className="rockexplorer-access-route" icon={<Navigation size={15}/>} onClick={onRoute}>{t('Route to here')}</Button>:null}
  <ObsoleteNotice record={{obsolete,sources:sources??[]}}/>
  {border?<p className="rockexplorer-access-border" data-border={border.outcome}><Tag color="warning">{border.outcome==='STARTS_INSIDE'?
    t('Starts inside the sector: not drawn on the map'):border.gapMetres!==null?t('Ends {metres} m short of the sector',{metres:Math.round(border.gapMetres)}):
    t('Ends short of the sector')}</Tag> <small>{t('Reported to the source for correction')}</small></p>:null}
  {children}
 </article>;
}
export function AccessSummary({items}:{items:readonly {label:string;value:ReactNode}[]}){
 return <dl className="rockexplorer-access-summary">{items.map(item=><div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>;
}
/** The owner's walking time and climb for an approach, computed from the walk and the pinned terrain. */
export function ApproachWalkSummary({walk}:{walk:{seconds:number|null;ascentMetres:number|null;descentMetres:number|null}|null|undefined}){
 const {t}=useExplorerLanguage();if(!walk)return null;
 const parts=[walk.seconds!==null&&walk.seconds>0?`${t('Walking time')} ≈ ${Math.max(1,Math.round(walk.seconds/60))} min`:null,
  walk.ascentMetres!==null?`${t('Elevation gain')} ${Math.round(walk.ascentMetres)} m`:null,walk.descentMetres!==null?`${t('Elevation loss')} ${Math.round(walk.descentMetres)} m`:null].filter(Boolean);
 if(!parts.length)return null;
 return <p className="rockexplorer-approach-walk">{parts.join(' · ')} <small title={t('Calculated by Rockexplorer from the walk and the terrain')}>{t('Computed')}</small></p>;
}
export type AccessRating={label:string;stars:1|2|3|undefined;basis:'calculated'|'estimated'|'manual'|'unknown';detail?:string};
export function AccessRatingTags({values}:{values:readonly AccessRating[]}){
 const {t}=useExplorerLanguage();return <div className="rockexplorer-access-ratings">{values.map(value=><Tag key={value.label} title={[t(value.basis==='manual'?'Manual override':value.basis==='estimated'?'Estimated':value.basis==='calculated'?'Calculated':'Unknown'),value.detail].filter(Boolean).join(' · ')}>
  {value.label} {value.stars?'★'.repeat(value.stars):'—'}{value.basis==='manual'?<span aria-label={t('Manual override')}> ✎</span>:value.basis==='estimated'?<span aria-label={t('Estimated')}> ≈</span>:null}
 </Tag>)}</div>;
}
