import {useEffect,useMemo,useRef,useState} from 'react'
import {List} from 'lucide-react'
import type {Map as LibreMap} from 'maplibre-gl'
import type {Context} from '@rock/contract'
import {GeographicSymbol} from '@topomare/rockexplorer/GeographicSymbol'
import {containerBoundsCenter,containerZoomSteps} from '@topomare/rockexplorer/map/container-zoom'
import {mapContainerScreen} from '@topomare/rockexplorer/map/selection-camera'
import {compactCount} from '@topomare/rockexplorer/map/group-artwork'
import {countryFlag,geographicPins,readRoots,SUBDIVISION_OPEN_ZOOM,type GeographicPin,type GeoTarget} from './geography'
import {breakdown,useGeographicIndex,type useSearchAreas,type Visibility} from './geographic-index'
import {browsePath} from './visibility'
import {useRead,type PageData} from './records'
import {listing} from './results'

export function useGeographicMap(ctx:Context,map:LibreMap|undefined,enabled:boolean,query:string,
  visibility:Visibility,search:ReturnType<typeof useSearchAreas>){
  const [camera,set]=useState<{map:LibreMap;zoom:number}>()
  useEffect(()=>{
    if(!map||!enabled)return
    const read=()=>set({map,zoom:Number(map.getZoom().toFixed(5))})
    let detail=map.getZoom()>=SUBDIVISION_OPEN_ZOOM
    const crossing=()=>{
      const next=map.getZoom()>=SUBDIVISION_OPEN_ZOOM
      if(next!==detail){detail=next;read()}
    }
    read()
    map.on('zoom',crossing)
    map.on('zoomend',read);map.on('rotateend',read);map.on('resize',read)
    return ()=>{map.off('zoom',crossing).off('zoomend',read).off('rotateend',read).off('resize',read)}
  },[map,enabled])
  const params=new URLSearchParams(query)
  const {request,geographic}=listing(new URLSearchParams(),params)
  const active=enabled&&geographic&&!!map&&(camera?.map===map?camera.zoom:map.getZoom())<SUBDIVISION_OPEN_ZOOM
  const page=useRead<PageData>(ctx,active?browsePath('items',request,ctx.access):null,{load:readRoots,acrossRefresh:true})
  const index=useGeographicIndex(ctx,active?page.data:undefined,query,visibility,search)
  const {groups,pending,failed,partial}=index
  const unavailable=active&&!!(page.failed||failed||partial)
  const pins=useMemo(()=>{
    if(!active||!groups||!map||camera?.map!==map||pending||unavailable)return []
    const screen=mapContainerScreen(map)
    return geographicPins(groups,camera.zoom,area=>{
      const [w,s,e,n]=area.openBounds
      return containerZoomSteps([[w,s],[e,n]],screen)?.open??0
    })
  },[active,groups,map,camera,pending,unavailable])
  // One switch for every marker source, including while the authorized outline loads.
  // If the summary fails or nothing has a geographic parent, retain the detail view.
  const overview=active&&!unavailable&&(!groups||pending||pins.length>0)
  return {pins,overview,unavailable}
}

// Lay out only nearby labels, largest first. Reproject on movement without rerendering the catalogue.
export function GeographicPins({map,pins,ctx,browse}:{map:LibreMap;pins:GeographicPin[];ctx:Context;browse:(target:GeoTarget)=>void}){
  const host=useRef<HTMLDivElement>(null)
  const ordered=useMemo(()=>[...pins].sort((a,b)=>b.branch.total-a.branch.total||a.branch.id.localeCompare(b.branch.id)),[pins])
  useEffect(()=>{
    const paint=()=>{
      if(!host.current)return
      const {clientWidth:w,clientHeight:h}=map.getContainer()
      const used:{x:number;y:number}[]=[]
      ordered.forEach(({branch},i)=>{
        const element=host.current!.children[i] as HTMLElement
        const point=map.project(branch.area!.label)
        element.hidden=point.x< -55||point.x>w+55||point.y< -23||point.y>h+23
        if(element.hidden)return
        const x=point.x
        let y=point.y
        for(let step=1;step<=used.length*2&&used.some(p=>Math.abs(p.x-x)<108&&Math.abs(p.y-y)<43);step++)
          y=point.y+Math.ceil(step/2)*(step%2?44:-44)
        used.push({x,y})
        element.style.transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px) translate(-50%,-50%)'
      })
    }
    paint()
    map.on('move',paint);map.on('resize',paint)
    return ()=>{map.off('move',paint).off('resize',paint)}
  },[map,ordered])
  return <div className="rx-geo-pins" ref={host}>
    {ordered.map(({branch,zoom})=>{
      const area=branch.area!,summary=area.name+' · '+branch.total.toLocaleString(ctx.lang)+' · '+breakdown(branch,ctx)
      const list=ctx.t('View in list','Ver na lista')+' · '+area.name
      const [w,s,e,n]=area.openBounds
      return <div hidden key={area.id} className="rx-geo-pin" data-geo-id={area.id} data-count={branch.total}>
        <button type="button" aria-label={summary} title={summary} onClick={()=>map.easeTo({center:containerBoundsCenter([[w,s],[e,n]]),zoom,duration:350})}>
          <GeographicSymbol level={area.level} flag={countryFlag(area.id)}/>{compactCount(branch.total)}
        </button>
        <button type="button" aria-label={list} title={list} onClick={()=>browse({country:branch.country,area})}><List size={16} aria-hidden/></button>
      </div>
    })}
  </div>
}
