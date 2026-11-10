import {Space,Tag,Typography} from 'antd';
import {useExplorerLanguage} from './ExplorerProvider.js';
export type CharacteristicValue=
 | {key:'LANDING'|'APPROACH_STEEPNESS'|'APPROACH_SAFETY';value:{stars:1|2|3}}
 | {key:'HIGHBALL';value:{heightMetres?:number|undefined}}
 | {key:'TIDE_DEPENDENT';value:{maximumUsableHeightMetres?:number|undefined;referenceStation?:string|undefined}}
 | {key:'APPROACH_DISTANCE';value:{stars:1|2|3;distanceMetres:number}}
 | {key:'SIT_START'|'TRAVERSE';value:Record<string,never>};
const labels={LANDING:'Landing',HIGHBALL:'Highball',TIDE_DEPENDENT:'Tide dependent',APPROACH_DISTANCE:'Approach distance',APPROACH_STEEPNESS:'Approach steepness',APPROACH_SAFETY:'Approach safety',SIT_START:'Sit start',TRAVERSE:'Traverse'};
export function characteristicLabel(value:CharacteristicValue,t:(key:string,values?:Record<string,string|number>)=>string=key=>key):string{
 const label=t(labels[value.key]);
 if(value.key==='SIT_START'||value.key==='TRAVERSE')return label;
 if(value.key==='HIGHBALL')return value.value.heightMetres?`${label} · ${value.value.heightMetres} m`:label;
 if(value.key==='TIDE_DEPENDENT')return value.value.maximumUsableHeightMetres!==undefined?`${t('Tide')} ≤ ${value.value.maximumUsableHeightMetres} m · ${value.value.referenceStation??t('Reference station not recorded')} · ${t('chart datum')}`:label;
 return `${'★'.repeat(value.value.stars)} · ${label.toLowerCase()}${value.key==='APPROACH_DISTANCE'?` · ${Math.round(value.value.distanceMetres)} m`:''} · ${value.value.stars} ${t('of 3 stars')}`;
}
export function CharacteristicTags({values}:{values:readonly CharacteristicValue[]}){
 const {t}=useExplorerLanguage();
 if(!values.length)return <Typography.Text type="secondary">{t('No characteristics recorded')}</Typography.Text>;
 return <Space wrap>{values.map(value=><Tag key={value.key} aria-label={characteristicLabel(value,t)}>{characteristicLabel(value,t)}</Tag>)}</Space>;
}
