import {Alert,Tag} from 'antd';
import type {ClimbingRecord,Obsolete} from './climbing/model.js';
import {useExplorerLanguage} from './ExplorerProvider.js';

type Marked={obsolete?:Obsolete|undefined;sources:readonly {sourceId:string;title?:string|null|undefined}[]};
/** The guides the obsolete contributions came from, by the titles the record carries; the producer otherwise. */
export function obsoleteSourceName(record:Marked):string|undefined{
  const ids=new Set(record.obsolete?.sourceIds??[]);
  const titles=[...new Set(record.sources.flatMap(source=>ids.has(source.sourceId)&&source.title?[source.title]:[]))];
  return titles.length?titles.join(', '):undefined;
}
/** "Obsolete: awaiting an update from <source>" (user decision 2026-11-19), with why and since when. Shown on the
 * record's own details and access cards; a record's children carry their own notice only if they are obsolete too. */
export function ObsoleteNotice({record}:{record:Marked}){
  const {t,dateLocale}=useExplorerLanguage(),obsolete=record.obsolete;
  if(!obsolete)return null;
  const since=new Intl.DateTimeFormat(dateLocale,{day:'numeric',month:'short',year:'numeric'}).format(new Date(obsolete.since));
  const why=obsolete.reason==='PRODUCER_UPDATE'?obsolete.detail??t('Its producer announced an update.'):
    t('Read by the retired import pipeline. The current import has not delivered it again yet, so it may be out of date.');
  return <Alert className="rockexplorer-obsolete-notice" type="warning" showIcon icon={<span className="rockexplorer-obsolete-badge" aria-hidden="true"/>}
    data-obsolete-reason={obsolete.reason}
    message={t('Obsolete: awaiting an update from {source}',{source:obsoleteSourceName(record)??'Rockingest'})}
    description={<>{why} <span className="rockexplorer-obsolete-since">{t('Since {date}',{date:since})}</span></>}/>;
}
export function ObsoleteTag({record}:{record:Pick<ClimbingRecord,'obsolete'>}){
  const {t}=useExplorerLanguage();
  return record.obsolete?<Tag className="rockexplorer-obsolete-tag" icon={<span className="rockexplorer-obsolete-badge" aria-hidden="true"/>}>{t('Obsolete')}</Tag>:null;
}
