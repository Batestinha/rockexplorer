import { BodyText, Button, Checkbox, ComboBox, Empty, ListRow, ListRowContent, Progress, RecordList, Space } from "@topomare/ui";
import type {ReactNode} from 'react';

import {Download,FolderOpen,Trash2} from 'lucide-react';
import {useExplorerLanguage} from './ExplorerProvider.js';
export type OfflineAreaInclude={key:string;label:string;checked:boolean;onChange:(checked:boolean)=>void};
export type OfflinePackSummary={id:string;name:string;complete:boolean;savedAt:string;done:number;total:number;/** Shown after the date, such as the size. */detail?:string|undefined};
export type OfflineAreaChoices={
  scope:{value:string;options:{value:string;label:string;disabled?:boolean}[];onChange:(value:string)=>void;disabled?:boolean|undefined};
  detail:{value:number;options:readonly number[];onChange:(value:number)=>void};
  includes:readonly OfflineAreaInclude[];
  /** Application notices, such as layers that stay online only. */notice?:ReactNode;
  estimate?:string|undefined;progress:number;onEstimate:()=>void;onDownload:()=>void;
};
export type OfflinePackListProps={
  busy:boolean;packs:readonly OfflinePackSummary[];canResume:boolean;onResume:(pack:OfflinePackSummary)=>void;onDelete:(pack:OfflinePackSummary)=>void;
  /** Mounts a saved pack again, for applications whose packs are opened explicitly. */onOpen?:((pack:OfflinePackSummary)=>void)|undefined;
};
/** The areas saved on this device, with resume for incomplete ones, and open or delete for each. */
export function OfflinePackList({busy,packs,canResume,onResume,onDelete,onOpen}:OfflinePackListProps){
  const {t,dateLocale}=useExplorerLanguage();
  return <RecordList className="rockexplorer-offline-packs" header={<BodyText strong>{t('Saved areas')}</BodyText>} records={[...packs]} emptyMessage={<Empty description={t('No saved areas yet.')} />} renderRow={pack=><ListRow actions={[
    ...(!pack.complete&&canResume?[<Button key="resume" disabled={busy} onClick={()=>onResume(pack)}>{t('Resume')}</Button>]:[]),
    ...(pack.complete&&onOpen?[<Button key="open" disabled={busy} icon={<FolderOpen size={15} aria-hidden="true"/>} onClick={()=>onOpen(pack)}>{t('Open area')}</Button>]:[]),
    <Button key="delete" disabled={busy} icon={<Trash2 size={15} aria-hidden="true"/>} aria-label={t('Delete download {name}',{name:pack.name})} onClick={()=>onDelete(pack)} />]}>
    <ListRowContent title={pack.name} description={`${new Date(pack.savedAt).toLocaleString(dateLocale)}${pack.detail?` · ${pack.detail}`:''}${pack.complete?'':` · ${t('incomplete')} ${pack.done}/${pack.total}`}`} />
  </ListRow>} />;
}
export type OfflineAreaPanelProps=OfflinePackListProps&{
  /** Absent while the store is locked or the application is offline: only the saved areas show. */area?:OfflineAreaChoices|undefined;
};
/** Saving a map area for offline use: what to save, how detailed, how big, and the
 * areas already saved. The application supplies the choices and runs the download. */
export function OfflineAreaPanel({area,...list}:OfflineAreaPanelProps){
  const {t}=useExplorerLanguage(),{busy}=list;
  return <Space direction="vertical" size="middle" style={{width:'100%'}} className="rockexplorer-offline-area">
    {area?<>
    <ComboBox aria-label={t('Download area')} value={area.scope.value} disabled={area.scope.disabled??false} onChange={area.scope.onChange} options={area.scope.options} style={{width:'100%'}} />
    <ComboBox aria-label={t('Map detail')} value={area.detail.value} onChange={area.detail.onChange} options={area.detail.options.map(value=>({value,label:`${t('Map detail')} ${value}`}))} style={{width:'100%'}} />
    {area.includes.map(include=><Checkbox key={include.key} checked={include.checked} onChange={e=>include.onChange(e.target.checked)}>{include.label}</Checkbox>)}
    {area.notice}
    <Space wrap><Button disabled={busy} onClick={area.onEstimate}>{t('Estimate size')}</Button><Button variant="primary" icon={<Download size={17} aria-hidden="true"/>} busy={busy} onClick={area.onDownload}>{t('Download / resume')}</Button></Space>
    {area.estimate?<BodyText>{area.estimate}</BodyText>:null}{busy?<Progress percent={area.progress} />:null}
    </>:null}
    <OfflinePackList {...list}/>
  </Space>;
}
