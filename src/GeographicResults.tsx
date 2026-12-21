import { Alert, BodyParagraph, BodyText, Button, Heading, ListRow, ListRowContent, RecordList, Space, Tag } from "@topomare/ui";
import type {ReactNode} from 'react';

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
    <Heading level={5}><MapPin size={16}/> {t('Places & POIs')}</Heading>
    {coordinate?<RecordList className="rockexplorer-coordinate-result" records={[coordinate]} renderRow={entry=><ListRow key={entry.featureId}><ListRowContent title={<Button variant="link" icon={<Crosshair size={14} aria-hidden="true"/>} onClick={()=>onSelect(entry)}>{entry.name}</Button>} description={<BodyText type="secondary">{t('Coordinates')} · {t('latitude, longitude')}</BodyText>} /></ListRow>} />:null}
    {group?.message?<Alert tone={group.state==='UNAVAILABLE'?'warning':'info'} title={t(group.message)} action={group.state==='UNAVAILABLE'?<Button onClick={onRetry}>{t('Retry')}</Button>:null} />:null}
    <RecordList loading={loading} records={group?.entries??[]} style={{maxHeight:280,overflowY:'auto'}} emptyMessage={coordinate?t('No named places match.'):t(group?.state==='UNAVAILABLE'?'Geographic search unavailable.':'No places or POIs match.')} renderRow={entry=><ListRow key={entry.featureId}><ListRowContent title={<Button variant="link" onClick={()=>onSelect(entry)}>{entry.name}</Button>} description={<Space direction="vertical" size={2}><BodyText type="secondary">{[t(entry.category.replaceAll('_',' ').toLowerCase()),entry.locality?(entry.localityRelation==='NEAR'?`${t('near')} `:'')+entry.locality:undefined,entry.regionLabel??entry.countryCode??entry.territory].filter(Boolean).join(' · ')}</BodyText><Tag icon={<MapPin size={12}/>}>{t('Map place')}</Tag></Space>} /></ListRow>} />
    {group?.provider?.kind==='LIVE'?<BodyParagraph type="secondary">{group.provider.attribution}</BodyParagraph>:null}
    {group?.snapshot?<BodyParagraph type="secondary">{group.snapshot.attribution} · {t('source snapshot')} {group.snapshot.snapshotAt.slice(0,10)}</BodyParagraph>:null}{footer}
  </section>;
}
