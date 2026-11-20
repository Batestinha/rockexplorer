import type {ReactNode} from 'react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {UnverifiedTag} from './UnverifiedPresentation.js';
import {fieldVerification,type Verification} from './climbing/unverified.js';
import type {RopedClimb} from './climbing/roped-model.js';
import type {z} from 'zod';
import type {EquipmentConditionSchema} from './climbing/record-information.js';

type EquipmentCondition=z.infer<typeof EquipmentConditionSchema>;
const STYLES={SPORT:'Sport',TRAD:'Traditional',MIXED:'Mixed protection',UNKNOWN:null} as const;
const COMPONENTS={BOLTS:'Bolts',BELAY:'Belay',ANCHOR:'Anchor',OTHER:'Other'} as const;
const CONDITIONS={GOOD:'Good',WORN:'Worn',CORRODED:'Corroded',MISSING:'Missing',UNSAFE:'Unsafe',UNKNOWN:'Unknown'} as const;

/** What a climber needs to know about a roped climb at a glance, on every row that lists it (user, 2026-11-20: "bolt
 * condition, gear needed, rope length, etc."): protection, length, pitches, bolts, quickdraws, rope, the gear to bring,
 * obligatory and aid grades, seriousness, and the latest stated condition of its bolts, belays and anchors. Only what is
 * recorded is shown; a marked reading keeps its "Unverified" beside it. */
export function ClimbRowFacts({roped,equipment=[],pitchCount,verification}:{roped?:RopedClimb|undefined;equipment?:readonly EquipmentCondition[]|undefined;
  pitchCount?:number|undefined;verification?:Verification|undefined}){
  const {t}=useExplorerLanguage();
  const mark=(key:string)=><UnverifiedTag entry={fieldVerification({verification},'roped',key)}/>;
  const facts:ReactNode[]=[];
  const add=(key:string,text:string|null|undefined,markKey?:string)=>{if(text)facts.push(<span key={key}>{text}{markKey?mark(markKey):null}</span>);};
  if(roped){
    const style=STYLES[roped.protectionStyle];add('style',style?t(style):null,'protectionStyle');
    add('length',typeof roped.lengthMetres==='number'?`${roped.lengthMetres} m`:null,'lengthMetres');
  }
  add('pitches',pitchCount&&pitchCount>1?t('{count} pitches',{count:pitchCount}):null);
  if(roped){
    add('bolts',typeof roped.boltCount==='number'?`${t('Bolts')} ${roped.boltCount}`:null,'boltCount');
    add('quickdraws',typeof roped.quickdrawCount==='number'?`${t('Quickdraws')} ${roped.quickdrawCount}`:null,'quickdrawCount');
    add('rope',typeof roped.ropeLengthMetres==='number'?`${t('Rope length')} ${roped.ropeLengthMetres} m`:null,'ropeLengthMetres');
    add('obligatory',roped.obligatoryGrade?`${t('Obligatory grade')} ${roped.obligatoryGrade.value}`:null,'obligatoryGrade');
    add('aid',roped.aidGrade?`${t('Aid grade')} ${roped.aidGrade}`:null,'aidGrade');
  }
  // The latest statement per component (bolts, belay, anchor): the condition a climber meets now.
  const latest=new Map<string,EquipmentCondition>();
  for(const entry of equipment){const key=entry.component??'OTHER',seen=latest.get(key);
    if(!seen||(entry.observedAt??entry.sourceDate??'')>=(seen.observedAt??seen.sourceDate??''))latest.set(key,entry);}
  const lines:ReactNode[]=[
    ...(roped?.gearNotes?[<span key="gear">{t('Gear')}: {roped.gearNotes}{mark('gearNotes')}</span>]:[]),
    ...[...latest].map(([component,entry])=><span key={'equipment:'+component}>{t(COMPONENTS[component as keyof typeof COMPONENTS]??'Other')}: {
      entry.condition?t(CONDITIONS[entry.condition]):entry.text}{entry.condition&&entry.text&&entry.text!==entry.condition?` — ${entry.text}`:''}{
      entry.observedAt?` (${entry.observedAt.slice(0,10)})`:entry.sourceDate?` (${entry.sourceDate})`:''}</span>),
    ...(roped?.equipmentObservations.length?[(()=>{const o=[...roped.equipmentObservations].sort((a,b)=>a.observedAt.localeCompare(b.observedAt)).at(-1)!;
      return <span key="observed">{t('Equipment observations')}: {o.note} ({o.observedAt.slice(0,10)}){mark('equipmentObservations')}</span>;})()]:[]),
    ...(roped?.seriousness?[<span key="seriousness">{t('Seriousness / commitment')}: {roped.seriousness}{mark('seriousness')}</span>]:[]),
  ];
  if(!facts.length&&!lines.length)return null;
  return <div className="rockexplorer-climb-facts">
    {facts.length?<p className="rockexplorer-climb-facts-line">{facts.flatMap((fact,i)=>i?[' · ',fact]:[fact])}</p>:null}
    {lines.map((line,i)=><p key={i} className="rockexplorer-climb-facts-note">{line}</p>)}
  </div>;
}
