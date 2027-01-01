import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {layoutLabels,type Box,type LabelPlacement} from './geographic-layout'
import type {Map as LibreMap} from 'maplibre-gl'
import type {MapLocationSource} from '@topomare/rockexplorer/map/map-location-service'
import type {Context} from '@rock/contract'
import {GeographicSymbol,geographicSummary} from '@topomare/rockexplorer/GeographicSymbol'
import {containerBoundsCenter,containerZoomSteps} from '@topomare/rockexplorer/map/container-zoom'
import {mapContainerScreen} from '@topomare/rockexplorer/map/selection-camera'
import {branchTarget,landingBounds,countryFlag,geographicPins,readRoots,SUBDIVISION_OPEN_ZOOM,type GeographicPin,type GeoTarget} from './geography'
import {useGeographicIndex,type useSearchAreas,type Visibility} from './geographic-index'
import {browsePath} from './visibility'
import {useBrowsePage,useLocationScope} from './LocationScope'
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
  const {request,geographic,opening}=listing(new URLSearchParams(),params)
  const active=enabled&&geographic&&!!map&&(camera?.map===map?camera.zoom:map.getZoom())<SUBDIVISION_OPEN_ZOOM
  const page=useBrowsePage(ctx,active?browsePath('items',request,ctx.access):null,{load:readRoots,acrossRefresh:true})
  const index=useGeographicIndex(ctx,active?page.data:undefined,query,visibility,search)
  const {groups,pending,failed,partial}=index
  const scope=useLocationScope()
  // The index resolves identities independently of optional point lookups.
  // Keep the available pins with the totals warning. With no resolved group
  // the detail view remains available as before.
  const unavailable=active&&!!(page.failed||partial)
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
  return {pins,overview,unavailable:unavailable||!!(active&&failed)||!!scope?.data?.incomplete,filtered:!opening}
}

// Measure both variants when fonts or contents change. Camera movement only reprojects the anchors.
export function GeographicPins({map,pins,ctx,filtered,browse,location}:{
  map:LibreMap;location:MapLocationSource;pins:GeographicPin[];ctx:Context;filtered:boolean;browse:(target:GeoTarget)=>void
}){
  const host=useRef<HTMLDivElement>(null)
  // An index refresh can briefly remove every marker. Keep placement by area
  // across those gaps, scoped to the current map.
  const placements=useMemo(()=>new Map<string,LabelPlacement>(),[map])
  const ordered=useMemo(()=>[...pins].sort((a,b)=>b.branch.total-a.branch.total||a.branch.id.localeCompare(b.branch.id)),[pins])
  useLayoutEffect(()=>{
    if(!ordered.length)return
    const layer=host.current!
    const entries=ordered.map(({branch},i)=>{
      const element=layer.children[i] as HTMLElement
      const variants=Array.from(element.querySelectorAll<HTMLElement>('.geo-symbol'))
      const line=element.querySelector('i')!,button=element.querySelector('button')!
      return {id:branch.area!.id,element,variants,line,button,anchor:branch.area!.label,sizes:[] as {width:number;height:number}[]}
    })
    const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)')
    let fix=location.getSnapshot().fix
    const paint=()=>{
      const frame=layer.getBoundingClientRect()
      const used:Box[]=[]
      layer.parentElement?.querySelectorAll('.map-navigation,.maplibregl-ctrl-group,.rockexplorer-map-controls button,.workspace-location-control,.rx-area,.rx-map-status').forEach(control=>{
        const rect=control.getBoundingClientRect()
        if(rect.width&&rect.height)used.push({x:rect.left-frame.left,y:rect.top-frame.top,width:rect.width,height:rect.height})
      })
      // Neighbours just outside the viewport still determine the preferred side.
      const anchors=entries.map(({anchor})=>map.project(anchor))
      const position=fix?map.project(fix.coordinate):undefined
      const slots=layoutLabels(anchors,frame,entries.map(e=>e.sizes),used,position,entries.map(e=>placements.get(e.id)))
      for(const [i,{id,element,line}] of entries.entries()){
        const point=anchors[i]!
        const previous=placements.get(id)
        const slot=slots[i]
        element.style.visibility=slot?'visible':'hidden'
        if(!slot)continue
        const {box,index,ax,ay,preference}=slot
        placements.set(id,preference)
        // If a collision forces a new side, fade it in without sliding across
        // another marker or delaying the connector behind the moving map.
        if(previous&&previous.direction!==preference.direction&&!reducedMotion.matches){
          element.animate([{opacity:0},{opacity:1}],{duration:140,easing:'ease-out'})
        }
        element.dataset.compact=String(index===1)
        element.style.transform='translate('+box.x+'px,'+box.y+'px)'
        line.hidden=!slot.showLine
        const dx=point.x-box.x-ax,dy=point.y-box.y-ay
        line.style.width=Math.hypot(dx,dy)+'px'
        line.style.transform='translate('+ax+'px,'+ay+'px) rotate('+Math.atan2(dy,dx)+'rad)'
      }
    }
    const measure=()=>{
      for(const entry of entries)entry.sizes=entry.variants.map(node=>({width:node.offsetWidth,height:entry.button.offsetHeight}))
      paint()
    }
    const observer=new ResizeObserver(measure)
    for(const entry of entries)for(const variant of entry.variants)observer.observe(variant)
    measure()
    map.on('move',paint);map.on('resize',measure)
    const unsubscribe=location.subscribe(()=>{
      const next=location.getSnapshot().fix
      if(next!==fix){fix=next;paint()}
    })
    return ()=>{unsubscribe();observer.disconnect();map.off('move',paint);map.off('resize',measure)}
  },[map,ordered,filtered,ctx.lang,location,placements])
  if(!ordered.length)return null
  return <div className="rx-geo-pins" ref={host}>
    {ordered.map(({branch,zoom})=>{
      const area=branch.area!,summary=geographicSummary(branch,filtered,ctx.lang)
      const title=area.name+' · '+summary.text
      const target=branchTarget(branch)
      const listOnly=target.listOnly
      const identity={level:area.level,name:area.name,flag:countryFlag(area.id)}
      return <div key={area.id} className="rx-geo-pin" data-geo-id={area.id} data-count={branch.total}>
        <i aria-hidden/>
        <button type="button" aria-label={(listOnly?ctx.t('Show in list','Mostrar na lista'):ctx.t('Zoom in','Aproximar'))+' · '+title} title={title} onClick={()=>{
          browse(target)
          if(listOnly)return
          const [w,s,e,n]=landingBounds(target,box=>
            (map.cameraForBounds(box,{padding:24,bearing:map.getBearing()})?.zoom??0)>=zoom)
          map.easeTo({center:containerBoundsCenter([[w,s],[e,n]]),zoom,duration:350})
        }}>
          <GeographicSymbol {...identity} summary={summary}/>
          {area.name.length>10&&<GeographicSymbol {...identity} summary={summary} compact/>}
        </button>
      </div>
    })}
  </div>
}
