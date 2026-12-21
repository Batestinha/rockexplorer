import { Space, Tag } from "@topomare/ui";

import {useExplorerLanguage} from './ExplorerProvider.js';
import {ApproachPassagesSchema,passageRating,type ApproachPassage,type ApproachPassageKind} from './climbing/approach-passages.js';

export const PASSAGE_KIND_LABELS:Record<ApproachPassageKind,string>={RAPPEL:'Rappel',VIA_FERRATA:'Via ferrata',CLIMB:'Climbing passage',
  DOWNCLIMB:'Downclimb',SCRAMBLE:'Scramble',LADDER:'Ladder',RUNGS:'Rungs',CHAINS:'Chains',FIXED_ROPE:'Fixed rope',ASSISTED:'Assisted passage'};
// What a walker must know about each kind, so its absence is said, not hidden (e7, 2026-11-20: "não indicado").
const GRADED=new Set<ApproachPassageKind>(['CLIMB','DOWNCLIMB','SCRAMBLE','VIA_FERRATA']);
const HEIGHT=new Set<ApproachPassageKind>(['RAPPEL','CLIMB','DOWNCLIMB','SCRAMBLE','LADDER','RUNGS']);
const ROPE=new Set<ApproachPassageKind>(['RAPPEL']);
const HARNESS=new Set<ApproachPassageKind>(['RAPPEL','VIA_FERRATA','CLIMB','FIXED_ROPE']);
const ANCHORS=new Set<ApproachPassageKind>(['RAPPEL','VIA_FERRATA','FIXED_ROPE','CHAINS']);
const RETREAT=new Set<ApproachPassageKind>(['RAPPEL','DOWNCLIMB']);
const AT={START:'At the start',END:'At the end',ALONG:'Along the walk',UNKNOWN:'Place not stated'} as const;
const ANCHOR_LABELS={FIXED:'Fixed anchors',NATURAL:'Natural anchors',NONE:'No anchors',UNKNOWN:'Anchors not stated'} as const;
const DIRECTIONS={DOWN:'Going down',UP:'Going up',BOTH:'Both ways'} as const;

/** The passages an approach or a walk carries, whatever adapter supplied them; values that no longer parse are left out. */
export function readApproachPassages(value:unknown):ApproachPassage[]{return ApproachPassagesSchema.safeParse(value??[]).data??[];}

/** On an approach's card (2026-11-20): every passage kind at a glance, the high ones (rappel, via ferrata, climbing) stronger,
 * and "Sem retorno" when one cannot be undone. */
export function ApproachPassageBadges({passages}:{passages:readonly ApproachPassage[]}){
  const {t}=useExplorerLanguage();if(!passages.length)return null;
  const kinds=[...new Set(passages.map(p=>p.kind))];
  return <Space wrap size={4} className="rockexplorer-passage-badges" aria-label={t('Passages')}>
    {kinds.map(kind=><Tag key={kind} color={passageRating(kind)==='HIGH'?'volcano':'gold'}>{t(PASSAGE_KIND_LABELS[kind])}</Tag>)}
    {passages.some(p=>p.committing===true)?<Tag color="red">{t('No retreat')}</Tag>:null}
  </Space>;
}

/** Each passage in full: what it is, where, how high, its grade, the gear it needs and whether it can be undone. What the guide
 * does not say is said ("não indicado") wherever a walker needs it. */
export function ApproachPassageList({passages}:{passages:readonly ApproachPassage[]}){
  const {t}=useExplorerLanguage();if(!passages.length)return null;
  return <section className="rockexplorer-passages" aria-label={t('Passages')}><h5>{t('Passages')}</h5><ul>{passages.map(p=>{
    const facts:string[]=[];
    if(!p.position.point)facts.push(t(AT[p.position.at]));
    if(GRADED.has(p.kind)||p.grade)facts.push(p.grade?`${t('Grade')} ${p.grade}`:t('Grade not stated'));
    if(HEIGHT.has(p.kind)||typeof p.verticalMetres==='number')facts.push(typeof p.verticalMetres==='number'?t('{metres} m high',{metres:p.verticalMetres}):t('Height not stated'));
    if(typeof p.lengthMetres==='number')facts.push(t('{metres} m long',{metres:p.lengthMetres}));
    if(ROPE.has(p.kind)||typeof p.gear.ropeMetres==='number')facts.push(typeof p.gear.ropeMetres==='number'?t('Rope {metres} m',{metres:p.gear.ropeMetres}):t('Rope not stated'));
    if(HARNESS.has(p.kind)||p.gear.harness===true)facts.push(p.gear.harness===true?t('Harness'):p.gear.harness===false?t('No harness'):t('Harness not stated'));
    if(ANCHORS.has(p.kind)||(p.gear.anchors&&p.gear.anchors!=='UNKNOWN'))facts.push(t(ANCHOR_LABELS[p.gear.anchors??'UNKNOWN']));
    if(p.direction)facts.push(t(DIRECTIONS[p.direction]));
    const retreat=p.committing===true?t('No retreat once done'):RETREAT.has(p.kind)&&p.committing===null?t('Retreat not stated'):null;
    return <li key={p.passageId} data-passage-kind={p.kind}>
      <strong>{t(PASSAGE_KIND_LABELS[p.kind])}</strong> · {facts.join(' · ')}
      {retreat?<> · <span className={p.committing?'rockexplorer-passage-committing':undefined}>{retreat}</span></>:null}
      {p.gear.items?.length?<small> · {t('Bring')}: {p.gear.items.join(', ')}</small>:null}
      {p.note?<p>{p.note}</p>:null}
      {p.origin==='OSM'?<small> · {t('From OpenStreetMap')}</small>:null}
    </li>;})}</ul></section>;
}
