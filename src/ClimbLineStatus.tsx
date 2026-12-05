import {Tag,Tooltip} from 'antd';
import {useExplorerLanguage} from './ExplorerProvider.js';

export function ClimbLinePending({reason,expanded=false}:{reason?:string|undefined;expanded?:boolean}){
  const {t}=useExplorerLanguage();
  if(!reason)return null;
  const label=t('Drawn line pending');
  if(expanded)return <p data-climb-line-pending="true"><strong>{label}</strong> · {reason}</p>;
  return <Tooltip title={reason} trigger={['hover','focus','click']}>
    <Tag data-climb-line-pending="true" tabIndex={0} aria-label={`${label}: ${reason}`}>{label}</Tag>
  </Tooltip>;
}
