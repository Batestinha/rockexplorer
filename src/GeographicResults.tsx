import type {ReactNode} from 'react';
import {Alert,Button,List,Space,Tag,Typography} from 'antd';
import {Crosshair,MapPin} from 'lucide-react';
import {coordinateGeographicEntry,parseCoordinateQuery} from './map/coordinate-search.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
export type GeographicEntry={featureId:string;name:string;category:string;locality:string|null;localityRelation:'WITHIN'|'NEAR'|'UNKNOWN';territory?:string|undefined;regionLabel?:string|undefined;countryCode?:string|undefined;location:{type:'Point';coordinates:[number,number]};bounds:{west:number;south:number;east:number;north:number}|null};
export type GeographicGroup={state:'READY'|'UNAVAILABLE'|'NOT_REQUESTED';entries:GeographicEntry[];nextCursor:string|null;message:string|null;snapshot:{attribution:string;snapshotAt:string}|null;provider?:{attribution:string;kind:'LIVE'|'SNAPSHOT'}};
/** The search text, when given, adds a typed coordinate as the first result.
 * It needs no provider, quota or downloaded region, so it also works offline. */
export function GeographicResults({group,loading,onSelect,onRetry,footer,query}:{group:GeographicGroup|undefined;loading:boolean;onSelect:(entry:GeographicEntry)=>void;onRetry:()=>void;footer?:ReactNode;query?:string|undefined}){
  const {t}=useExplorerLanguage();
  const point=query?parseCoordinateQuery(query):null,coordinate=point?coordinateGeographicEntry(point):undefined;
  return <section aria-label={t('Places & POIs')} style={{minWidth:0}}>
    <Typography.Title level={5}><MapPin size={16}/> {t('Places & POIs')}</Typography.Title>
    {coordinate?<List className="rockexplorer-coordinate-result" dataSource={[coordinate]} renderItem={entry=><List.Item key={entry.featureId}><List.Item.Meta
      title={<Button type="link" icon={<Crosshair size={14} aria-hidden="true"/>} onClick={()=>onSelect(entry)}>{entry.name}</Button>}
      description={<Typography.Text type="secondary">{t('Coordinates')} · {t('latitude, longitude')}</Typography.Text>}/></List.Item>}/>:null}
    {group?.message?<Alert type={group.state==='UNAVAILABLE'?'warning':'info'} message={t(group.message)} action={group.state==='UNAVAILABLE'?<Button onClick={onRetry}>{t('Retry')}</Button>:null}/>:null}
    <List loading={loading} dataSource={group?.entries??[]} style={{maxHeight:280,overflowY:'auto'}} locale={{emptyText:coordinate?t('No named places match.'):t(group?.state==='UNAVAILABLE'?'Geographic search unavailable.':'No places or POIs match.')}}
      renderItem={entry=><List.Item key={entry.featureId}><List.Item.Meta title={<Button type="link" onClick={()=>onSelect(entry)}>{entry.name}</Button>}
        description={<Space direction="vertical" size={2}><Typography.Text type="secondary">{[t(entry.category.replaceAll('_',' ').toLowerCase()),entry.locality?(entry.localityRelation==='NEAR'?`${t('near')} `:'')+entry.locality:undefined,entry.regionLabel??entry.countryCode??entry.territory].filter(Boolean).join(' · ')}</Typography.Text><Tag icon={<MapPin size={12}/>}>{t('Map place')}</Tag></Space>}/></List.Item>}/>
    {group?.provider?.kind==='LIVE'?<Typography.Paragraph type="secondary">{group.provider.attribution}</Typography.Paragraph>:null}
    {group?.snapshot?<Typography.Paragraph type="secondary">{group.snapshot.attribution} · {t('source snapshot')} {group.snapshot.snapshotAt.slice(0,10)}</Typography.Paragraph>:null}{footer}
  </section>;
}
