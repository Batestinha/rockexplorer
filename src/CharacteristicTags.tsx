import {Space,Tag,Typography} from 'antd';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {ROCK_TYPE_LEAVES} from './map/rock-types.js';
import {ADDITIONAL_CHARACTERISTIC_DEFINITIONS,type AdditionalCharacteristic} from './climbing/characteristic-details.js';
export type CharacteristicValue=
 | {key:'LANDING'|'APPROACH_STEEPNESS'|'APPROACH_SAFETY';value:{stars:1|2|3}}
 | {key:'HIGHBALL';value:{heightMetres?:number|undefined}}
 | {key:'TIDE_DEPENDENT';value:{maximumUsableHeightMetres?:number|undefined;referenceStation?:string|undefined}}
 | {key:'APPROACH_DISTANCE';value:{stars:1|2|3;distanceMetres:number}}
 | {key:'SIT_START'|'TRAVERSE';value:Record<string,never>}
 | {key:'QUALITY';value:{stars:number;outOf?:number|undefined}}
 | {key:'ROCK_TYPE';value:{printed?:string|undefined;rockTypeIds?:readonly string[]|undefined}}
 | (AdditionalCharacteristic extends infer C?C extends AdditionalCharacteristic?Pick<C,'key'|'value'>:never:never);
export const characteristicLabels:Record<CharacteristicValue['key'],string>={LANDING:'Landing',HIGHBALL:'Highball',TIDE_DEPENDENT:'Tide dependent',APPROACH_DISTANCE:'Approach distance',APPROACH_STEEPNESS:'Approach steepness',APPROACH_SAFETY:'Approach safety',SIT_START:'Sit start',TRAVERSE:'Traverse',QUALITY:'Quality',ROCK_TYPE:'Rock type',
 ...Object.fromEntries(Object.entries(ADDITIONAL_CHARACTERISTIC_DEFINITIONS).map(([key,value])=>[key,value.presentation.label]))} as Record<CharacteristicValue['key'],string>;
const rockTypeNames=new Map(ROCK_TYPE_LEAVES.map(leaf=>[leaf.id,leaf]));
export function characteristicLabel(value:CharacteristicValue,t:(key:string,values?:Record<string,string|number>)=>string=key=>key,language:'en'|'pt'='en'):string{
 const label=t(characteristicLabels[value.key]);
 if('observations' in value.value)return label;
 if(value.key==='SIT_START'||value.key==='TRAVERSE')return label;
 // A rating keeps its own scale: 0 stars is a rating, and stars are drawn only on a scale the source states. Without one
 // the number is shown as printed, "5 · scale unknown" as in the ratings (e7 for the user, 2026-11-22: five stars implied a
 // 5-of-5 scale the guide never stated).
 if(value.key==='QUALITY'){const {stars,outOf}=value.value;
  if(outOf!==undefined)return `${'★'.repeat(stars)}${'☆'.repeat(Math.max(0,outOf-stars))} · ${label.toLowerCase()} · ${stars}/${outOf}`;
  return `${label.toLowerCase()} ${stars} · ${t('scale unknown')}`;}
 if(value.key==='ROCK_TYPE'){
  const named=(value.value.rockTypeIds??[]).map(id=>rockTypeNames.get(id)).filter((leaf):leaf is NonNullable<typeof leaf>=>Boolean(leaf))
   .map(leaf=>language==='pt'?leaf.portuguese:leaf.name);
  return `${label} · ${named.length?named.join(', '):value.value.printed??''}`;
 }
 if(value.key==='HIGHBALL')return value.value.heightMetres?`${label} · ${value.value.heightMetres} m`:label;
 if(value.key==='TIDE_DEPENDENT')return value.value.maximumUsableHeightMetres!==undefined?`${t('Tide')} ≤ ${value.value.maximumUsableHeightMetres} m · ${value.value.referenceStation??t('Reference station not recorded')} · ${t('chart datum')}`:label;
 return 'stars' in value.value?`${'★'.repeat(value.value.stars)} · ${label.toLowerCase()}${value.key==='APPROACH_DISTANCE'?` · ${Math.round(value.value.distanceMetres)} m`:''} · ${value.value.stars} ${t('of 3 stars')}`:label;
}
export function CharacteristicTags({values}:{values:readonly CharacteristicValue[]}){
 const {t,language}=useExplorerLanguage();
 if(!values.length)return <Typography.Text type="secondary">{t('No characteristics recorded')}</Typography.Text>;
 return <Space wrap>{values.map(value=>{const label=characteristicLabel(value,t,language==='pt'?'pt':'en');
  return <Tag key={value.key} aria-label={label}>{label}</Tag>;})}</Space>;
}
