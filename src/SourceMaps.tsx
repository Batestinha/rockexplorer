import {useState} from 'react';
import {Button,Image,Skeleton,Typography} from 'antd';
import {Expand} from 'lucide-react';
import type {ClimbingRecord} from './climbing/model.js';
import {useExplorerLanguage} from './ExplorerProvider.js';

/** A guide's own map of a place (SOURCE_MAP media), as one card: the cropped figure, or the
 * page when the map fills it, with the full printed page one click away (user, 2026-11-10). */
export type SourceMapView={mapId:string;pageNumber:number;order:number;citation:string;
  /** The image shown: the figure when the map was cropped, otherwise the page. */
  shownUrl:string|undefined;
  /** The whole printed page, opened by "Full page". */
  pageUrl:string|undefined;
  cropped:boolean};

type SourceMapReference=Pick<ClimbingRecord['media'][number],'id'|'kind'|'attribution'|'source'>;

/** Groups a place's SOURCE_MAP references by map: one PAGE each, and a FIGURE when it was cropped.
 * A map without its page is not shown. Ordered as the guide reading delivered them. Only the
 * place's own references are passed in: an area does not show its sectors' maps. */
export function sourceMapViews<T extends SourceMapReference>(media:readonly T[],url:(reference:T)=>string|undefined):SourceMapView[]{
  const maps=new Map<string,{page?:T;figure?:T}>();
  for(const reference of media){
    if(reference.kind!=='SOURCE_MAP'||!reference.source)continue;
    const entry=maps.get(reference.source.mapId)??{};
    if(reference.source.role==='PAGE')entry.page??=reference;else entry.figure??=reference;
    maps.set(reference.source.mapId,entry);
  }
  return [...maps.values()].flatMap(({page,figure})=>{
    if(!page?.source)return [];
    const pageUrl=url(page),figureUrl=figure?url(figure):undefined;
    return [{mapId:page.source.mapId,pageNumber:page.source.page,order:page.source.order,citation:page.attribution??'',
      shownUrl:figureUrl??pageUrl,pageUrl,cropped:Boolean(figure)}];
  }).sort((a,b)=>a.order-b.order||a.mapId.localeCompare(b.mapId));
}

/** The place's original guide maps, read-only, for an Overview tab. Nothing renders without maps. */
export function SourceMaps({maps,title}:{maps:readonly SourceMapView[];title?:string|undefined}){
  const {t}=useExplorerLanguage();const [open,setOpen]=useState<string|null>(null);
  if(!maps.length)return null;
  const heading=title??t('Original guide maps');
  return <section className="rockexplorer-source-maps" aria-label={heading}>
    <Typography.Title level={5}>{heading}</Typography.Title>
    {maps.map(map=>{
      const caption=map.citation||t('Page {page}').replace('{page}',String(map.pageNumber));
      return <figure key={map.mapId} className="rockexplorer-source-map">
        {map.shownUrl?<Image src={map.shownUrl} alt={caption} referrerPolicy="no-referrer"
          preview={map.pageUrl?{src:map.pageUrl,visible:open===map.mapId,onVisibleChange:visible=>setOpen(visible?map.mapId:null),
            mask:t(map.cropped?'Full page':'Open large viewer')}:false}/>:<Skeleton.Image active/>}
        <figcaption>
          <Typography.Text type="secondary">{caption}</Typography.Text>
          {/* Phones have no hover mask: the full page needs its own named control. */}
          {map.pageUrl?<Button size="small" type="link" icon={<Expand size={14} aria-hidden/>} onClick={()=>setOpen(map.mapId)}>
            {t(map.cropped?'Full page':'Open large viewer')}</Button>:null}
        </figcaption>
      </figure>;
    })}
  </section>;
}
