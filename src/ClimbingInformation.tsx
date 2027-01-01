import { BodyText } from "@topomare/ui";
import type {ReactNode} from 'react';

import {useExplorerLanguage} from './ExplorerProvider.js';
import {CharacteristicTags,characteristicLabels,type CharacteristicValue} from './CharacteristicTags.js';
import {CharacteristicMutationValueSchema,ApproachDistanceCharacteristicValueV1Schema,type CharacteristicKey} from './climbing/characteristics.js';
import {climbingCharacteristicAppliesTo} from './climbing/characteristic-registry.js';
import {ClimbingKindSchema} from './climbing/model.js';
import {RecordInformationSchema,informationAppliesTo,type RecordInformationField} from './climbing/record-information.js';
import type {ObservationBasisSchema} from './climbing/characteristic-details.js';
import {UnverifiedTag} from './UnverifiedPresentation.js';
import {fieldVerification,type Verification} from './climbing/unverified.js';
import type {z} from 'zod';

export const ACCESS_CHARACTERISTICS:readonly CharacteristicKey[]=['DRYING_TIME','WET_SENSITIVE','SEA_EXPOSURE','SUN_EXPOSURE','WIND_EXPOSURE','SEASONAL_SUITABILITY','TIDE_DEPENDENT','APPROACH_STEEPNESS','APPROACH_SAFETY','APPROACH_DISTANCE'];
/** How a place is reached: shown with a sector's approaches, and with every other record's details. */
export const APPROACH_CHARACTERISTICS:readonly CharacteristicKey[]=['APPROACH_STEEPNESS','APPROACH_SAFETY','APPROACH_DISTANCE'];
export const CLIMBING_CHARACTERISTICS:readonly CharacteristicKey[]=['QUALITY','LANDING','HIGHBALL','ROCK_TYPE','WALL_ANGLE','HOLD_TYPES','MOVEMENT_STYLE','MORPHO','ROCK_STABILITY','SIT_START','TRAVERSE','START_POSITION','FINISH_RULE'];
const headings={disciplines:'Discipline',gradeApplications:'Grade applicability',accessRules:'Access restrictions and site rules',history:'Ascent and development history',equipment:'Equipment observations',descents:'Descent / Downclimb',classifications:'Guide classifications',gradeReadings:'Grades as printed'};
const kinds:Record<string,string>={CLOSURE:'Closure',CAPACITY_LIMIT:'Capacity limit',PERMISSION:'Permission',SITE_PRACTICE:'Local practice',FIRST_ASCENT:'First ascent',OPENED:'Opening',EQUIPPED:'Equipping',FIRST_FREE_ASCENT:'First free ascent',REBOLTED:'Rebolting',DEVELOPMENT:'Development',DOWNCLIMB:'Downclimb',WALK:'Walk',RAPPEL:'Rappel',LOWER_OFF:'Lower off',BOLTS:'Bolts',BELAY:'Belay',ANCHOR:'Anchor',OTHER:'Other equipment',STYLE:'Style',TYPE:'Type',TABLE:'Guide table',PHOTO_CAPTION:'Photo caption',SCHEMATIC:'Schematic'};
type Basis=z.infer<typeof ObservationBasisSchema>;
/** A record's characteristics as the shared tags read them; values that no longer parse are left out. */
export function parseCharacteristicValues(characteristics:unknown):CharacteristicValue[]{
 return Array.isArray(characteristics)?characteristics.flatMap((raw:unknown):CharacteristicValue[]=>{
  if(!raw||typeof raw!=='object')return [];
  const value=raw as Record<string,unknown>;
  if(value.key==='APPROACH_DISTANCE'){
   const parsed=ApproachDistanceCharacteristicValueV1Schema.safeParse(value.value);
   return parsed.success?[{key:'APPROACH_DISTANCE' as const,value:parsed.data}]:[];
  }
  const parsed=CharacteristicMutationValueSchema.safeParse({key:value.key,valueSchemaVersion:value.valueSchemaVersion,value:value.value});
  return parsed.success?[parsed.data]:[];
 }):[];
}
/** The panel sections that show qualified statements (2026-11-20): "details" holds everything except, for a sector, how it
 * is reached ("approach": steepness, safety, distance and access rules) and the ascent history (AscentHistory). The other
 * keys are the earlier tabs, kept for application editors. */
export type InformationSection='details'|'approach'|'sources'|'climbing'|'access'|'history';
type Source={sourceId:string;title?:string|undefined;url?:string|null|undefined};
/** Render qualified statements where people need them; no inferred conditions
 * or ratings. The sources section additionally names their evidence origin. */
export function ClimbingInformation({kind,characteristics,information,section,sources=[],characteristicAction,informationAction,computed,verification,referenceOnly=false,approachElsewhere=false}:{
 kind:string;characteristics?:unknown;information?:unknown;section:InformationSection;sources?:readonly Source[];
 /** With "details": the record shows how it is reached in its own approach section, so those statements stay there. */
 approachElsewhere?:boolean|undefined;referenceOnly?:boolean;
 characteristicAction?:((key:CharacteristicKey)=>ReactNode)|undefined;informationAction?:((key:RecordInformationField)=>ReactNode)|undefined;
 /** The keys the owner computed from the walk and the terrain (approachDerived(record).computed). Without it, every DERIVED
  * value is labelled computed. */
 computed?:ReadonlySet<CharacteristicKey>|undefined;
 /** The record's unverified readings: a marked characteristic or information entry carries "Unverified" (2.6.0). */
 verification?:Verification|undefined;
}){
 const {t,dateLocale}=useExplorerLanguage(),parsedKind=ClimbingKindSchema.safeParse(kind).data;
 const values=parseCharacteristicValues(characteristics);
 // Approach derivations (2026-11-19): a value the owner computed from the walk and the terrain is labelled as computed.
 const derived:ReadonlySet<string>=computed??new Set(Array.isArray(characteristics)?characteristics.flatMap((raw:unknown)=>raw&&typeof raw==='object'&&
  (raw as Record<string,unknown>).resolution==='DERIVED'?[String((raw as Record<string,unknown>).key)]:[]):[]);
 const details=RecordInformationSchema.safeParse(information).data;
 const keys:readonly CharacteristicKey[]=section==='details'?[...CLIMBING_CHARACTERISTICS,...ACCESS_CHARACTERISTICS.filter(key=>!(approachElsewhere&&APPROACH_CHARACTERISTICS.includes(key)))]:
  section==='approach'?APPROACH_CHARACTERISTICS:section==='climbing'?CLIMBING_CHARACTERISTICS:section==='access'?ACCESS_CHARACTERISTICS:section==='sources'?values.map(v=>v.key):[];
 const fields:RecordInformationField[]=section==='details'?['gradeApplications','disciplines','gradeReadings','classifications','equipment','descents',...(approachElsewhere?[]:['accessRules' as const])]:section==='approach'?['accessRules']:
  section==='climbing'?['equipment','descents']:section==='access'?['accessRules']:section==='history'?['history']:['accessRules','history','equipment','descents','classifications','gradeReadings','gradeApplications','disciplines'];
 const enumLabel=(value:string)=>t(value.toLowerCase().replaceAll('_',' '));
 const qualifications=(entry:Basis)=>{
  const value=entry as Basis&Record<string,unknown>,parts:string[]=[];
  for(const key of ['types','position','kind','condition']){
   const item=value[key];if(Array.isArray(item))parts.push(item.map(v=>enumLabel(String(v))).join(', '));
   else if(typeof item==='string'&&!kinds[item])parts.push(enumLabel(item));
  }
  for(const [key,label] of [['minimumHours','Minimum hours'],['maximumHours','Maximum hours'],['conditions','Conditions'],['holds','Starting holds'],['direction','Wind direction'],['material','Material'],['reason','Reason'],['lengthMetres','Length (metres)']] as const)
   if(value[key]!==undefined)parts.push(`${t(label)}: ${String(value[key])}`);
  for(const [key,label] of [['sensitive','Sensitive when wet'],['mandatory','Mandatory']] as const)
   if(typeof value[key]==='boolean')parts.push(`${t(label)}: ${t(value[key]?'Yes':'No')}`);
  if(Array.isArray(value.months))parts.push(value.months.map(month=>new Intl.DateTimeFormat(dateLocale,{month:'long'}).format(new Date(2000,Number(month)-1,1))).join(', '));
  if(value.recurrence){const recurrence=value.recurrence as {start:string;end:string};parts.push(`${t('Every year')}: ${recurrence.start} – ${recurrence.end}`);}
  if(value.validFrom)parts.push(`${t('Valid from')}: ${String(value.validFrom)}`);
  if(value.validUntil)parts.push(`${t('Valid until')}: ${String(value.validUntil)}`);
  if(value.capacity){const capacity=value.capacity as {maximum:number;unit:string};parts.push(`${t('Maximum')}: ${capacity.maximum} ${enumLabel(capacity.unit)}`);}
  return parts.length?<small>{parts.join(' · ')}</small>:null;
 };
 const provenance=(entry:Basis,showSource=section==='sources')=>{
  const source=sources.find(source=>source.sourceId===entry.sourceId);
  return <>{entry.observedAt?<small>{t('Observed')}: <time dateTime={entry.observedAt}>{entry.observedAt.slice(0,10)}</time></small>:null}
   {entry.sourceDate?<small>{t('Source date')}: {entry.sourceDate}</small>:null}
   {showSource&&source?.title?<small>{source.url&&/^https?:/u.test(source.url)?<a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>:source.title}</small>:null}</>;
 };
 return <div className="rockexplorer-information">
  {keys.map(key=>{
   const value=values.find(value=>value.key===key),action=parsedKind&&climbingCharacteristicAppliesTo(key,parsedKind)?characteristicAction?.(key):undefined;
   if(!value)return null;
   return <section key={key} aria-label={t(characteristicLabels[key])}><div className="rockexplorer-information-heading"><h5>{t(characteristicLabels[key])}</h5><UnverifiedTag entry={fieldVerification({verification},'characteristics',key)}/>{action}</div>
    {value&&'observations' in value.value?<ul>{value.value.observations.map((observation,index)=><li key={index}><p>{observation.text}</p>{qualifications(observation)}{provenance(observation)}</li>)}</ul>:
     value?<><CharacteristicTags values={[value]}/>{derived.has(key)?<small title={t('Calculated by Rockexplorer from the walk and the terrain')}>{t('Computed')}</small>:null}</>:
      <BodyText type="secondary">{t('Not recorded')}</BodyText>}
   </section>;
  })}
  {fields.map(field=>{
   const entries=details?.[field]??[],action=informationAppliesTo(field,kind)?informationAction?.(field):undefined;
   if(!entries.length)return null;
   return <section key={field} aria-label={t(headings[field])}><div className="rockexplorer-information-heading"><h5>{t(headings[field])}</h5><UnverifiedTag entry={fieldVerification({verification},'information',field)}/>{action}</div>
    {entries.length?<ul>{entries.map(entry=>{const label='kind' in entry&&entry.kind?kinds[entry.kind]:'component' in entry&&entry.component?kinds[entry.component]:undefined;
     return <li key={entry.id}>{label?<strong>{t(label)}</strong>:null}{
      referenceOnly&&field==='accessRules'&&entry.id==='rockingest:directions'
        ?<details key={entry.text}><summary>{t('Guide text · Reference only · Do not use for navigation')}</summary><p>{entry.text}</p></details>
        :<p>{entry.text}</p>}
      {'dateText' in entry&&entry.dateText?<small>{entry.dateText}</small>:'from' in entry&&entry.from?<small>{entry.from}{entry.until?` – ${entry.until}`:''}</small>:null}
      {'people' in entry&&entry.people?.length?<small>{entry.people.join(', ')}</small>:null}
      {qualifications(entry)}
      {provenance(entry,field==='gradeReadings'||section==='sources')}
     </li>;
    })}</ul>:<BodyText type="secondary">{t('Not recorded')}</BodyText>}
   </section>;
  })}
 </div>;
}

/** Who opened or first climbed a line and when, in one line per kind of event ("Opened by … on …"). It replaced the History
 * tab (2026-11-20): the only history delivered is a route's opening, so it sits in the route's Details. Each event is shown
 * once even when the guide repeats it, and the unverified marks of the history and of the first ascent stay beside it. */
export function AscentHistory({information,firstAscent,verification}:{information?:unknown;firstAscent?:string|null|undefined;verification?:Verification|undefined}){
 const {t}=useExplorerLanguage(),history=RecordInformationSchema.safeParse(information).data?.history??[];
 if(!history.length&&!firstAscent)return null;
 const groups=new Map<string,{people:string[];dates:string[];notes:string[]}>();
 const add=(list:string[],value:string|undefined)=>{const v=value?.trim();if(v&&!list.some(x=>x.localeCompare(v,undefined,{sensitivity:'base'})===0))list.push(v);};
 for(const event of history){
  const group=groups.get(event.kind)??{people:[],dates:[],notes:[]};groups.set(event.kind,group);
  const date=event.dateText??(event.from?event.from+(event.until?` – ${event.until}`:''):undefined);add(group.dates,date);
  // A guide's statement names the people itself unless they are listed separately.
  const statement=event.text!==date?event.text:undefined;
  if(event.people?.length){for(const person of event.people)add(group.people,person);add(group.notes,statement);}
  else add(group.people,statement);
 }
 const firstAscentShown=Boolean(firstAscent&&groups.get('FIRST_ASCENT')?.people.some(p=>p.localeCompare(firstAscent.trim(),undefined,{sensitivity:'base'})===0));
 const line=(kind:string,{people,dates,notes}:{people:string[];dates:string[];notes:string[]})=>{
  const who=people.join(', '),when=dates.join(', ');
  const text=kind==='OPENED'?who&&when?t('Opened by {people} on {date}',{people:who,date:when}):who?t('Opened by {people}',{people:who}):t('Opened on {date}',{date:when}):
   [t(kinds[kind]??kind),[who,when].filter(Boolean).join(' · ')].join(': ');
  return <li key={kind}>{text}{notes.length?<small> · {notes.join(' · ')}</small>:null}</li>;
 };
 return <section className="rockexplorer-ascent-history" aria-label={t('Ascent and development history')}>
  <div className="rockexplorer-information-heading"><h5>{t('Ascent and development history')}</h5><UnverifiedTag entry={fieldVerification({verification},'information','history')}/></div>
  <ul>{[...groups].map(([kind,group])=>line(kind,group))}
   {firstAscent&&!firstAscentShown?<li>{t('First ascent')}: {firstAscent} <UnverifiedTag entry={fieldVerification({verification},'roped','firstAscent')}/></li>:null}</ul>
 </section>;
}
