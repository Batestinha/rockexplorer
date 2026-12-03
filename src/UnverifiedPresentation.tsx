import {Alert,Tag,Tooltip} from 'antd';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {characteristicLabels} from './CharacteristicTags.js';
import {pathKey,type UnverifiedReason,type Verification,type VerificationEntry} from './climbing/unverified.js';

/** Unverified readings (user decision 2026-11-20): every shown value the producer could not verify carries the same
 * "Unverified" / "Não verificado" tag as an unverified connector, with why in its tooltip. */
export const UNVERIFIED_REASON_TEXT:Record<UnverifiedReason,string>={
  SETTLED_UNREVIEWED:'Rockingest could not confirm this reading in the guide',
  DOUBTFUL:'Read from the guide with doubts, not yet reviewed',
};
const FIELD_LABELS:Record<string,string>={name:'Name',description:'Description',grade:'Grade',printedLabel:'Printed number',
  'information[accessRules]':'Access restrictions and site rules','information[history]':'Ascent and development history',
  'information[equipment]':'Equipment observations','information[descents]':'Descent / Downclimb',
  'information[classifications]':'Guide classifications','information[gradeReadings]':'Grades as printed',
  'roped[protectionStyle]':'Protection','roped[lengthMetres]':'Length','roped[boltCount]':'Bolts','roped[gearNotes]':'Gear',
  'roped[firstAscent]':'First ascent','roped[obligatoryGrade]':'Obligatory grade','roped[aidGrade]':'Aid grade',
  'roped[seriousness]':'Seriousness / commitment','roped[equipmentObservations]':'Equipment observations',
  'roped[quickdrawCount]':'Quickdraws','roped[ropeLengthMetres]':'Rope length',
  'cliff[heightMetres]':'Height','cliff[aspectDegrees]':'Aspect','cliff[notes]':'Cliff notes','cliff[routeKinds]':'Route kinds',
  'climb[locationHint]':'Whereabouts'};
/** The English label of a marked path (translate with `t`). */
export function unverifiedFieldLabel(entry:{field:string;key?:string|undefined}):string{
  if(entry.field==='characteristics'&&entry.key)return characteristicLabels[entry.key as keyof typeof characteristicLabels]??entry.key;
  return FIELD_LABELS[pathKey(entry)]??pathKey(entry);
}
/** "Não verificado", optionally after what it is about ("Nome · Não verificado"). Nothing when the value is verified. */
export function UnverifiedTag({entry,subject}:{entry?:VerificationEntry|undefined;subject?:string|undefined}){
  const {t}=useExplorerLanguage();
  if(!entry)return null;
  const text=subject?`${subject} · ${t('Unverified')}`:t('Unverified');
  return <Tooltip title={t(UNVERIFIED_REASON_TEXT[entry.reason])}>
    <Tag className="rockexplorer-unverified-tag" data-unverified-field={pathKey(entry)} aria-label={`${text}: ${t(UNVERIFIED_REASON_TEXT[entry.reason])}`}>{text}</Tag>
  </Tooltip>;
}
/** At the top of a record's details: which shown values are unverified readings. */
export function UnverifiedSummary({record}:{record:{verification?:Verification|undefined}}){
  const {t}=useExplorerLanguage(),entries=record.verification?.unverified??[];
  if(!entries.length)return null;
  return <Alert className="rockexplorer-unverified-summary" type="info" showIcon data-unverified={entries.map(pathKey).join(' ')}
    message={t('Some details are not verified: {fields}',{fields:entries.map(entry=>t(unverifiedFieldLabel(entry))).join(', ')})}/>;
}
/** In the record's sources: each unverified reading, why, since when, and the producer's own note. Shown to everyone. */
export function UnverifiedNotes({record}:{record:{verification?:Verification|undefined}}){
  const {t,dateLocale}=useExplorerLanguage(),entries=record.verification?.unverified??[];
  if(!entries.length)return null;
  const date=(value:string)=>new Intl.DateTimeFormat(dateLocale,{day:'numeric',month:'short',year:'numeric'}).format(new Date(value));
  return <section className="rockexplorer-unverified-notes" aria-label={t('Unverified readings')}><h5>{t('Unverified readings')}</h5>
    <ul>{entries.map(entry=><li key={pathKey(entry)} data-unverified-field={pathKey(entry)}>
      <strong>{t(unverifiedFieldLabel(entry))}</strong>: {t(UNVERIFIED_REASON_TEXT[entry.reason])}
      {entry.note?<> · <q>{entry.note}</q></>:null} <small>{t('Since {date}',{date:date(entry.since)})}</small>
    </li>)}</ul></section>;
}
