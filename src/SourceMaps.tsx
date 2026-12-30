import { BodyText, Button, Heading, DialogPanel, SkeletonImage } from "@topomare/ui";
import {useState} from 'react';

import {Expand} from 'lucide-react';
import type {ClimbingRecord} from './climbing/model.js';
import {useExplorerLanguage} from './ExplorerProvider.js';

/** A guide's own map of a place (SOURCE_MAP media), as one card: the cropped figure, or the
 * page when the map fills it, with the full printed page one click away (user, 2026-11-10). */
export type SourceMapView={mapId:string;pageNumber:number|null;order:number;citation:string;
  /** The image shown: the figure when the map was cropped, otherwise the page. */
  shownUrl:string|undefined;
  /** The whole printed page, opened by "Full page". */
  pageUrl:string|undefined;
  originals:{number:number|null;url:string|undefined}[];
  cropped:boolean};

type SourceMapReference=Pick<ClimbingRecord['media'][number],'id'|'kind'|'attribution'|'source'>;

/** Groups a place's SOURCE_MAP references by map: one PAGE each, and a FIGURE when it was cropped.
 * A map without its page is not shown. Ordered as the guide reading delivered them. Only the
 * place's own references are passed in: an area does not show its sectors' maps. */
export function sourceMapViews<T extends SourceMapReference>(media:readonly T[],url:(reference:T)=>string|undefined):SourceMapView[]{
  const maps=new Map<string,{pages:T[];figure?:T}>();
  for(const reference of media){
    if(reference.kind!=='SOURCE_MAP'||!reference.source)continue;
    const entry=maps.get(reference.source.mapId)??{pages:[]};
    if(reference.source.role!=='FIGURE')entry.pages.push(reference);else entry.figure??=reference;
    maps.set(reference.source.mapId,entry);
  }
  const numberOf=(m:T)=>m.source?.role==='WEB'?null:m.source?.page??null;
  return [...maps.values()].flatMap<SourceMapView>(({pages,figure})=>{
    pages.sort((a,b)=>(numberOf(a)??0)-(numberOf(b)??0));const page=pages[0];
    if(figure?.source?.role!=='WEB'&&figure?.source?.joinedPages&&JSON.stringify(figure.source.joinedPages)!==JSON.stringify(pages.map(numberOf)))return [];
    if(!page?.source)return [];
    const pageUrl=url(page),figureUrl=figure?url(figure):undefined;
    return [{mapId:page.source.mapId,pageNumber:numberOf(page),order:page.source.order,citation:page.attribution??'',
      shownUrl:figureUrl??pageUrl,pageUrl,originals:pages.map(p=>({number:p.source?.role==='WEB'?null:p.source?.printedPage??numberOf(p),url:url(p)})),cropped:Boolean(figure)}];
  }).sort((a,b)=>a.order-b.order||a.mapId.localeCompare(b.mapId));
}

/** The place's original guide maps, read-only, for an Overview tab. Nothing renders without maps. */
export function SourceMaps({maps,title}:{maps:readonly SourceMapView[];title?:string|undefined}){
  const {t}=useExplorerLanguage();const [open,setOpen]=useState<{id:string;src:string}|null>(null),[limit,setLimit]=useState(12);
  if(!maps.length)return null;
  const heading=title??t('Original guide maps');
  return <section className="rockexplorer-source-maps" aria-label={heading}>
    <Heading level={5}>{heading}</Heading>
    {maps.slice(0,limit).map(map=>{
      const caption=map.citation||t('Page {page}').replace('{page}',String(map.pageNumber));
      return <figure key={map.mapId} className="rockexplorer-source-map">
        {map.shownUrl?<button type="button" aria-label={t('Open large viewer') + ': ' + caption}
          onClick={()=>setOpen({id:map.mapId,src:map.shownUrl!})}>
          <img src={map.shownUrl} alt={caption} referrerPolicy="no-referrer" />
        </button>:<SkeletonImage />}
        <figcaption>
          <BodyText type="secondary">{caption}</BodyText>
          {/* Phones have no hover mask: the full page needs its own named control. */}
          {map.originals.map(page=>page.url?<Button key={page.number} size="small" variant="link" icon={<Expand size={14} aria-hidden/>} onClick={()=>setOpen({id:map.mapId,src:page.url!})}>{map.originals.length>1?t('Page {page}').replace('{page}',String(page.number)):
              t(map.cropped?'Full page':'Open large viewer')}</Button>:null)}
        </figcaption>
      </figure>;
    })}
    {open && <DialogPanel open title={maps.find(map=>map.mapId===open.id)?.citation || heading}
      width="min(96vw, 1280px)" onDismiss={()=>setOpen(null)}>
      <img src={open.src} alt={heading} referrerPolicy="no-referrer" style={{maxHeight:'80vh',margin:'auto'}} />
    </DialogPanel>}
    {limit<maps.length?<Button onClick={()=>setLimit(limit+12)}>{t('More guide maps')}</Button>:null}
  </section>;
}
