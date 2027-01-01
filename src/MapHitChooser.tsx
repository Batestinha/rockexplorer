import {ObjectIcon} from './ObjectIcon.js'
import { Accordion, BodyText, Button, Space } from "@topomare/ui";
import {useEffect,useState} from 'react';

import type {MapHit,MapHitCollection,MapHitKind} from './map/map-hits.js';
import {coincidentPlaceMarkers} from './map/marker-point.js';
import {useExplorerLanguage as useLanguage} from './ExplorerProvider.js';
import {markedMapName} from './UnverifiedPresentation.js';
const PAGE_SIZE=50;
const CATEGORIES:readonly [MapHitKind,string][]=[
  ['PLACE','Places'],['CANDIDATE','Discovery candidates'],['APPROACH','Approach paths'],['PARKING','Parking'],
  ['AUTHORED_TRAIL','Rockdev trails'],['AUTHORITY_ROUTE','Official routes'],['ROAD','OSM roads'],['TRAIL','OSM trails'],['POI','OSM points of interest'],['BUILDING','Buildings'],['SCAN_CELL','Scan coverage'],
];
function HitCategory({hits,onSelect,onHighlight}:{hits:MapHit[];onSelect:(hit:MapHit)=>void;onHighlight:(hit:MapHit|undefined)=>void}){
  const {t}=useLanguage(),[page,setPage]=useState(0),pages=Math.max(1,Math.ceil(hits.length/PAGE_SIZE));
  const currentPage=Math.min(page,pages-1);
  useEffect(()=>setPage(current=>Math.min(current,pages-1)),[pages]);
  return <Space direction="vertical" style={{width:'100%'}}>
    {hits.slice(currentPage*PAGE_SIZE,(currentPage+1)*PAGE_SIZE).map(hit=><Button key={hit.key} className="map-hit-choice"
      data-object-id={hit.id} data-map-hit-kind={hit.kind}
      onMouseEnter={()=>onHighlight(hit)} onMouseLeave={()=>onHighlight(undefined)} onFocus={()=>onHighlight(hit)} onBlur={()=>onHighlight(undefined)} onClick={()=>onSelect(hit)}>
      <strong>{['PLACE','APPROACH','PARKING','AUTHORED_TRAIL','TRAIL'].includes(hit.kind) && <ObjectIcon kind={hit.kind==='PLACE'?hit.objectType:hit.kind} mix={hit.properties?.disciplineMix} context="type"/>} {markedMapName(hit.name,hit.properties,t)}</strong><span>{t(hit.objectType)}{hit.stage?` · ${t(hit.stage)}`:''}</span>{hit.context?<small>{hit.context}</small>:null}
    </Button>)}
    {pages>1?<Space><Button disabled={currentPage===0} onClick={()=>setPage(value=>value-1)}>{t('Previous')}</Button><span>{currentPage+1} / {pages}</span>
      <Button disabled={currentPage+1>=pages} onClick={()=>setPage(value=>value+1)}>{t('Next')}</Button></Space>:null}
  </Space>;
}
export function MapHitChooser({collection,onSelect,onHighlight,onZoom}:{collection:MapHitCollection;onSelect:(hit:MapHit)=>void;
  onHighlight:(hit:MapHit|undefined)=>void;onZoom:()=>void}){
  const {t}=useLanguage(),[expanded,setExpanded]=useState<string[]>(['PLACE']);
  const coincident=coincidentPlaceMarkers(collection.hits);
  useEffect(()=>{setExpanded(['PLACE']);},[collection.coordinate,collection.zoom,collection.contextPlaceId]);
  useEffect(()=>{onHighlight(undefined);},[collection,onHighlight]);
  useEffect(()=>()=>onHighlight(undefined),[onHighlight]);
  return <Space direction="vertical" className="map-hit-chooser">
    <BodyText>{t('{count} objects at this location',{count:collection.hits.length})}</BodyText>
    {collection.truncated?<BodyText type="secondary">{coincident
      ?t('More objects overlap here. Narrow the filters.')
      :t('More objects overlap here. Zoom to separate or narrow the filters.')}</BodyText>:null}
    {collection.hits.length===0?<BodyText role="status">{t('No matching objects remain. Change the filters or choose another location.')}</BodyText>:null}
    {collection.hits.length?<Accordion size="small" value={expanded} onValueChange={keys=>{setExpanded(typeof keys==='string'?[keys]:keys);onHighlight(undefined);}} sections={CATEGORIES.flatMap(([kind,label])=>{
        const hits=collection.hits.filter(hit=>hit.kind===kind);return hits.length?[{key:kind,
          label:<span data-map-hit-category={kind}>{t(label)} ({hits.length})</span>,
          children:<HitCategory key={`${kind}:${collection.coordinate?.join(',')??''}`} hits={hits} onSelect={onSelect} onHighlight={onHighlight}/> }]:[];
      })} />:null}
    {!coincident&&<Button disabled={!collection.hits.length} onClick={onZoom}>{t('Zoom to separate')}</Button>}
  </Space>;
}
