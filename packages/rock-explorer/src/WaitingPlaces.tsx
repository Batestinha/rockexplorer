import {positionStatus} from '@topomare/rockexplorer/map/marker-badges'
import {useEffect,useState} from 'react'
import {Marker,type Map as LibreMap} from 'maplibre-gl'
import type {Context,WaitingPlace} from '@rock/contract'
import {clusterClass,collisionPartitions} from '@topomare/rockexplorer/map/marker-collapse'
import {compactCount,groupArtwork,groupMarkerImage} from '@topomare/rockexplorer/map/group-artwork'
import {containerMarkerImage,mapMarkerImageId,markerImage,placeMarkerKey} from '@topomare/rockexplorer/map/presentation-registry'
import {markerDetail} from '@topomare/rockexplorer/map/marker-sizes'
import {markerDisplaySize,loadPlaceArtwork} from '@topomare/rockexplorer/map/place-artwork'
import {pinGroups} from './positions'
import {picture,paintPin,localLayout} from './pin-pictures'

/**
 * New places a person saved on this device that the service does not hold yet: drawn where they were put, with the
 * marker their kind has everywhere else, inside a ring that says they are only here. They are no records: a tap
 * leads to Activity, where saved work is sent, retried or discarded. Once delivered, the record itself is on the map.
 */
const STAGE='DEVELOPMENT_STARTED',none={BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0}
type Pin=WaitingPlace&{display:[number,number]}
function placePicture(place:WaitingPlace,zoom:number){
  const detail=markerDetail(zoom)
  if(place.kind==='REGION'||place.kind==='AREA'||place.kind==='SECTOR'){
    const kind=place.kind,id='rx-waiting:'+kind
    return {id,url:picture(id+':'+detail,()=>containerMarkerImage(kind,STAGE,none,detail))}
  }
  const kind=place.kind==='CLIFF'||place.kind==='CLIMBING_FACILITY'||place.kind==='SEARCH_AREA'?place.kind:'BOULDER'
  const key=placeMarkerKey({kind}),id=mapMarkerImageId(key,STAGE)
  return {id,url:picture(id+':'+detail,()=>markerImage(key,STAGE,detail))}
}

export function WaitingPlaces({ctx,map,active}:{ctx:Context;map:LibreMap|null;active:boolean}){
  const source=ctx.waiting
  const [places,set]=useState<WaitingPlace[]>(()=>source?.list()??[])
  const [visible,count]=useState<{shown:number;attention:boolean}>({shown:0,attention:false})
  useEffect(()=>{
    if(!source)return
    const read=()=>set(source.list())
    read()
    return source.subscribe(read)
  },[source])
  useEffect(()=>{
    if(!map||!active||!places.length)return
    const markers:Marker[]=[]
    function clear(){while(markers.length)markers.pop()?.remove()}
    const t=ctx.t
    const says=(place:WaitingPlace)=>place.state==='WAITING'?t('saved on this device, not sent yet','guardado neste dispositivo, por enviar')
      :t('not accepted, see Activity','não aceite, ver Atividade')
    const paint=()=>{
      clear()
      const zoom=map.getZoom(),view=map.getBounds(),limit=map.getMaxZoom()
      const pins:Pin[]=places.map(place=>({...place,display:place.point}))
      const layout=localLayout(map)
      for(const group of pinGroups(pins,zoom,collisionPartitions,Math.floor(limit),p=>clusterClass(p.kind))){
        if(!view.contains(group.point))continue
        const [pin]=group.pins,many=group.pins.length>1
        const el=document.createElement('button')
        el.type='button'
        el.className='rx-waiting-place'
        const face=groupArtwork(group.pins.map(p=>p.kind))
        const id='rx-waiting-group:'+face+':'+group.pins.length
        const shown=many?{id,url:picture(id,()=>groupMarkerImage(group.pins.length,0,none,face))}
          :placePicture(pin!,zoom)
        const size=Math.max(40,markerDisplaySize(zoom))
        positionStatus(el)
        paintPin(el,shown.url,size)
        const offset=layout.reserve(map.project(group.point),{size,radius:25,status:true,
          development:!many&&zoom>=13,...(many?{count:compactCount(group.pins.length)}:{})},78,'waiting:'+JSON.stringify(group.pins.map(p=>p.id)))
        el.dataset.marker=shown.id
        el.dataset.kind=many?'GROUP':pin!.kind
        // Anything refused among them is what the person has to see first.
        el.dataset.state=group.pins.some(place=>place.state!=='WAITING')?'ATTENTION':'WAITING'
        if(many)el.dataset.count=String(group.pins.length)
        el.title=many?t('{n} new places','{n} locais novos').replace('{n}',String(group.pins.length))+' · '+
            (el.dataset.state==='WAITING'?t('saved on this device, not sent yet','guardados neste dispositivo, por enviar'):t('see Activity','ver Atividade'))
          :(pin!.name||t('New place','Local novo'))+' · '+says(pin!)
        el.setAttribute('aria-label',el.title)
        el.onclick=e=>{
          e.stopPropagation()
          if(many&&group.splitZoom!==null&&map.getZoom()<limit-.01)
            map.easeTo({center:group.point,zoom:Math.min(limit,Math.max(group.splitZoom,map.getZoom()+1))})
          else ctx.navigate('activity')
        }
        markers.push(new Marker({subpixelPositioning:true,element:el,offset}).setLngLat(group.point).addTo(map))
        if(markers.length>=100)break
      }
      const attention=markers.some(marker=>marker.getElement().dataset.state==='ATTENTION')
      count(now=>now.shown===markers.length&&now.attention===attention?now:{shown:markers.length,attention})
    }
    let live=true
    const start=()=>{if(live){paint();map.on('moveend',paint)}}
    void loadPlaceArtwork().then(start,start)
    return ()=>{live=false;map.off('moveend',paint);clear();count({shown:0,attention:false})}
  },[map,active,places,ctx.lang])
  return active&&visible.shown>0?<span className="rx-waiting-key" data-state={visible.attention?'ATTENTION':'WAITING'}>{visible.attention
    ?ctx.t('Red ring · saved on this device, not accepted: see Activity','Anel vermelho · guardado neste dispositivo, não aceite: ver Atividade')
    :ctx.t('Amber ring · saved on this device, not sent yet','Anel âmbar · guardado neste dispositivo, por enviar')}</span>:null
}
