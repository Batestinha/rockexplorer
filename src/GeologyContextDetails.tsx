import {Button} from '@topomare/ui';
import {useExplorerLanguage as useLanguage} from './ExplorerProvider.js';
import {useLayoutEffect,useRef,useState} from 'react';
export type LnegUnit={collectionId:string;featureId:string;scale:50000|200000|1000000;name:string;lithology:string|null;age:string|null};
export type LnegMapSummary={id:string;scale:50000|200000|1000000;title:string;sourcePage:string;revision:string;legendCount:number};
type LnegContextResponse={samples:{coordinate:[number,number];status:'MAPPED'|'MISSING';selectedScale:50000|200000|1000000|null;units:LnegUnit[];maps:LnegMapSummary[]}[]};
type GeologyContextResponse={samples:{units:{sourceId:string;unitId:string;name:string;scaleDenominator:number}[]}[]};
type MapLayerInspection={samples:{sheets?:{published:boolean;code:string;title:string;url:string}[]|undefined}[]};
export function GeologyContextDetails({geology,geologyLoading,geologyError,context,contextLoading,contextError,onHighlightUnit,onOpenMap,onOpenSheet}:{geology?:MapLayerInspection;geologyLoading?:boolean;geologyError?:string;context?:LnegContextResponse['samples'][number]|GeologyContextResponse['samples'][number];contextLoading?:boolean;contextError?:string;onHighlightUnit?:(unit:LnegUnit)=>void;onOpenMap?:(map:LnegMapSummary)=>void;onOpenSheet?:(code:string)=>void}){
  const {t}=useLanguage();
  const publishedSheets=geology?.samples[0]?.sheets?.filter(sheet=>sheet.published)??[];
  const live=context&&'selectedScale' in context?context:undefined;
  const frozen=context&&!('selectedScale' in context)?context:undefined;
  return <>    <div className="map-context-geology"><strong>{t("Mapped geological unit")}</strong>
      {contextLoading?<span>{t("Reading mapped unit…")}</span>:contextError?<span>{contextError}</span>:live?.status==='MISSING'?<span>{t("No LNEG lithology polygon at this point.")}</span>:null}
      {live?.units.map(unit=><div className="map-context-units" key={`${unit.collectionId}:${unit.featureId}`}>
        <strong>{unit.name}</strong><small>{[unit.lithology,unit.age].filter(Boolean).join(' · ')}</small>
        <small>{t("LNEG 1:{value1} · {value2} · feature {value3}", {value1: unit.scale.toLocaleString(), value2: unit.collectionId, value3: unit.featureId})}</small>
        {onHighlightUnit?<Button flat size="small" type="button" onClick={()=>onHighlightUnit(unit)}>{t("Highlight mapped unit")}</Button>:null}
      </div>)}
      {live?<><strong>{t("Matching local maps")}</strong>{live.maps.length?live.maps.map(map=>onOpenMap
        ?<Button flat size="small" type="button" key={map.id} onClick={()=>{onOpenMap(map);}}>{t("{value1} · 1:{value2} · printed legend", {value1: map.title, value2: map.scale.toLocaleString()})}</Button>
        :<a key={map.id} href={map.sourcePage} target="_blank" rel="noreferrer">{map.title}</a>)
        :<span>{t("No local map at the selected scale here.")}</span>}</>:null}
      {frozen?<><small>{t("Frozen geology from an earlier offline bundle")}</small>{frozen.units.map(unit=><span key={`${unit.sourceId}:${unit.unitId}`}>{unit.name} · 1:{unit.scaleDenominator.toLocaleString()}</span>)}
        {geologyLoading?<span>{t("Reading retained sheets…")}</span>:geologyError?<span>{geologyError}</span>:publishedSheets.map(sheet=>onOpenSheet
          ?<Button flat size="small" type="button" key={sheet.code} onClick={()=>{onOpenSheet(sheet.code);}}>{t("Open {value1}", {value1: sheet.title})}</Button>
          :<a key={sheet.code} href={sheet.url} target="_blank" rel="noreferrer">{sheet.title}</a>)}</>:null}
      <small>{t("Mapped units describe regional context, not confirmed material at a particular rock.")}</small></div></>;
}
