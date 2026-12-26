import {useEffect,useRef,useState} from 'react'
import {Marker,type Map as LibreMap} from 'maplibre-gl'
import type {Context} from '@rock/contract'
import {groupAtAnchors,placeKinds,pinZoom,type PlaceKind,type Place} from './positions'
import {browsePath} from './visibility'

type Props={ctx:Context;map:LibreMap|null;active:boolean;scope:string;hiddenKinds?:string[];hiddenStages?:string[]}

export function DisplayPositions({ctx,map,active,scope,hiddenKinds,hiddenStages}:Props){
  const [positions,set]=useState<{scope:string}&ReturnType<typeof groupAtAnchors>>()
  const ref=useRef(ctx)
  ref.current=ctx
  const enabled=active&&map!==null&&Boolean(scope)
  const [visible,count]=useState(0)
  useEffect(()=>{
    if(!enabled)return
    const controller=new AbortController()
    const {signal}=controller
    const read=async()=>{
      const places:Place[]=[]
      for(const kind of placeKinds){
        let offset=0
        while(!signal.aborted){
          const q=new URLSearchParams({kind,mode:'FLAT',limit:'500',offset:String(offset)})
          const {items,total}=await ref.current.request<{items:(Place&{details?:{approximate?:boolean}})[];total:number}>(
            browsePath('items',q,ref.current.access),{signal})
          for(const row of items){
            const {id,kind,name,parentId,extent,geometry,lifecycle}=row
            // Browse has already removed placeholders. Generated sectors can carry surveyed extents.
            places.push({id,kind,name,parentId,extent,geometry,lifecycle,approximate:row.details?.approximate})
          }
          offset+=items.length
          if(!items.length||offset>=total)break
        }
      }
      if(!signal.aborted)set({scope,...groupAtAnchors(places)})
    }
    const timer=setTimeout(()=>void read().catch(()=>{if(!signal.aborted)set(undefined)}),1100)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[enabled,scope])
  useEffect(()=>{
    if(!map||!active||!positions||positions.scope!==scope)return
    const markers:Marker[]=[]
    function clear(){while(markers.length)markers.pop()?.remove()}
    const paint=()=>{
      clear()
      const cells=new Set<string>()
      for(const {anchor,members} of positions.groups){
        if(anchor.geometry?.type!=='Point'||!map.getBounds().contains(anchor.geometry.coordinates)
          ||hiddenKinds?.includes(anchor.kind)||hiddenStages?.includes(anchor.lifecycle??''))continue
        const n=members.filter(m=>map.getZoom()>=pinZoom[m.kind as PlaceKind]&&
          !hiddenKinds?.includes(m.kind)&&!hiddenStages?.includes(m.lifecycle??'')).length
        if(!n)continue
        const el=document.createElement('button')
        el.type='button'
        el.className='rx-unknown-position rx-count'
        el.textContent=n+' ?'
        el.title=anchor.name+' · '+n+' '+ref.current.t('unlocated places','locais por localizar')
        el.setAttribute('aria-label',el.title)
        el.onclick=e=>{
          e.stopPropagation()
          ref.current.navigate('explore',{selected:anchor.id,search:null})
        }
        markers.push(new Marker({element:el,offset:[0,34]}).setLngLat(anchor.geometry.coordinates).addTo(map))
        if(markers.length>=150)break
      }
      for(const pin of positions.pins){
        if(markers.length>=150)break
        if(map.getZoom()<pinZoom[pin.kind] || hiddenKinds?.includes(pin.kind) ||
          hiddenStages?.includes(pin.stage??'') || !map.getBounds().contains(pin.display))continue
        const p=map.project(pin.display)
        const cell=Math.floor(p.x/28)+':'+Math.floor(p.y/28)
        if(cells.has(cell))continue
        cells.add(cell)
        const el=document.createElement('button')
        el.type='button'
        el.className='rx-unknown-position'
        el.textContent=pin.kind[0]+'?'
        el.title=pin.name+' · '+ref.current.t('Position unknown','Posição desconhecida')
        el.setAttribute('aria-label',el.title)
        el.onclick=e=>{
          e.stopPropagation()
          ref.current.navigate('explore',{selected:pin.id,search:null})
        }
        markers.push(new Marker({element:el}).setLngLat(pin.display).addTo(map))
        if(markers.length>=150)break
      }
      count(markers.length)
    }
    paint()
    map.on('moveend',paint)
    return ()=>{map.off('moveend',paint);clear();count(0)}
  },[map,active,positions,scope,hiddenKinds,hiddenStages,ctx.lang])
  return active&&visible>0?<span className="rx-unknown-key">{ctx.t('Dotted pins · position unknown','Marcadores pontilhados · posição desconhecida')}</span>:null
}
