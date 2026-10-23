import type {ReactNode} from 'react';
import {Alert,Button,List,Space,Tag,Typography} from 'antd';
import {MapPin} from 'lucide-react';
import {useExplorerLanguage} from './ExplorerProvider.js';
export type GeographicEntry={featureId:string;name:string;category:string;locality:string|null;localityRelation:'WITHIN'|'NEAR'|'UNKNOWN';territory:'MAINLAND'|'MADEIRA'|'AZORES';location:{type:'Point';coordinates:[number,number]};bounds:{west:number;south:number;east:number;north:number}|null};
export type GeographicGroup={state:'READY'|'UNAVAILABLE'|'NOT_REQUESTED';entries:GeographicEntry[];nextCursor:string|null;message:string|null;snapshot:{attribution:string;snapshotAt:string}|null};
export function GeographicResults({group,loading,onSelect,onRetry,footer}:{group:GeographicGroup|undefined;loading:boolean;onSelect:(entry:GeographicEntry)=>void;onRetry:()=>void;footer?:ReactNode}){
  const {t}=useExplorerLanguage(),territories={MAINLAND:'Mainland Portugal',MADEIRA:'Madeira',AZORES:'Azores'};
  return <section aria-label={t('Places & POIs')} style={{minWidth:0}}>
    <Typography.Title level={5}><MapPin size={16}/> {t('Places & POIs')}</Typography.Title>
    {group?.message?<Alert type={group.state==='UNAVAILABLE'?'warning':'info'} message={t(group.message)} action={group.state==='UNAVAILABLE'?<Button onClick={onRetry}>{t('Retry')}</Button>:null}/>:null}
    <List loading={loading} dataSource={group?.entries??[]} style={{maxHeight:280,overflowY:'auto'}} locale={{emptyText:t(group?.state==='UNAVAILABLE'?'Geographic search unavailable.':'No places or POIs match.')}}
      renderItem={entry=><List.Item key={entry.featureId}><List.Item.Meta title={<Button type="link" onClick={()=>onSelect(entry)}>{entry.name}</Button>}
        description={<Space direction="vertical" size={2}><Typography.Text type="secondary">{[t(entry.category.replaceAll('_',' ').toLowerCase()),entry.locality?(entry.localityRelation==='NEAR'?`${t('near')} `:'')+entry.locality:undefined,t(territories[entry.territory])].filter(Boolean).join(' · ')}</Typography.Text><Tag icon={<MapPin size={12}/>}>{t('Map place · OpenStreetMap')}</Tag></Space>}/></List.Item>}/>
    {group?.snapshot?<Typography.Paragraph type="secondary">{group.snapshot.attribution} · {t('source snapshot')} {group.snapshot.snapshotAt.slice(0,10)}</Typography.Paragraph>:null}{footer}
  </section>;
}
