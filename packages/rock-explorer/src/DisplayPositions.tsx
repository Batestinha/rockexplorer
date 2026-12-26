import {useEffect,useRef,useState} from 'react'
import {Marker,type Map as LibreMap} from 'maplibre-gl'
import type {Context} from '@rock/contract'
import {collisionPartitions} from '@topomare/rockexplorer/map/marker-collapse'
import {disciplineMixes,mixKey,parseMixKey,sumMixes,type DisciplineMix} from '@topomare/rockexplorer/map/discipline-mix'
import {containerImageId,groupMarkerImage} from '@topomare/rockexplorer/map/group-artwork'
import {containerMarkerImage,mapMarkerImageId,markerImage,placeMarkerKey} from '@topomare/rockexplorer/map/presentation-registry'
import {loadPlaceArtwork} from '@topomare/rockexplorer/map/place-artwork'
import {hierarchyPlaces,type ExplorerItemV1} from '@rock/map'
import {groupAtAnchors,pinGroups,placeKinds,pinZoom,type DisplayPin,type PlaceKind,type Place} from './positions'
import {browsePath} from './visibility'

/** What the shared map would draw a place with: its kind's artwork, its stage, and for a container the climbing it holds. */
type Look=ReturnType<typeof hierarchyPlaces>[number]
/** The shared map's own marker pictures, as page images: a pin is the marker its place has everywhere else. */
const pictures=new Map<string,string>()
function picture(id:string,make:()=>ImageData):string{
  let url=pictures.get(id)
  if(!url){
    const image=make(),canvas=document.createElement('canvas')
    canvas.width=image.width;canvas.height=image.height
    canvas.getContext('2d')?.putImageData(image,0,0)
    url=canvas.toDataURL()
    if(pictures.size>600)pictures.clear()
    pictures.set(id,url)
  }
  return url
}
const none={BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0}
function pinPicture(pin:DisplayPin,look:Look|undefined,mixes:ReadonlyMap<string,DisciplineMix>):{id:string;url:string}{
  const stage=look?.lifecycle??'DEVELOPMENT_STARTED'
  if(pin.kind==='REGION'||pin.kind==='AREA'||pin.kind==='SECTOR'){
    // A container is ringed by the climbing it holds, as every container marker is.
    const kind=pin.kind,mix=mixes.get(pin.id),id=containerImageId(kind,stage,mix)
    return {id,url:picture(id,()=>containerMarkerImage(kind,stage,parseMixKey(mix?mixKey(mix):'none')??none))}
  }
  const key=placeMarkerKey(look??{kind:pin.kind}),id=mapMarkerImageId(key,stage)
  return {id,url:picture(id,()=>markerImage(key,stage))}
}
function groupPicture(pins:readonly DisplayPin[],mixes:ReadonlyMap<string,DisciplineMix>):{id:string;url:string}{
  const key=mixKey(sumMixes(pins.map(pin=>pin.id),mixes)),id='rx-unknown-group:'+pins.length+':'+key
  return {id,url:picture(id,()=>groupMarkerImage(pins.length,0,parseMixKey(key)??none))}
}

type Props={ctx:Context;map:LibreMap|null;active:boolean;scope:string;hiddenKinds?:string[];hiddenStages?:string[]}

export function DisplayPositions({ctx,map,active,scope,hiddenKinds,hiddenStages}:Props){
  const [positions,set]=useState<{scope:string;looks:Map<string,Look>;mixes:Map<string,DisciplineMix>}&ReturnType<typeof groupAtAnchors>>()
  const ref=useRef(ctx)
  ref.current=ctx
  const enabled=active&&map!==null&&Boolean(scope)
  const [visible,count]=useState(0)
  useEffect(()=>{
    if(!enabled)return
    const controller=new AbortController()
    const {signal}=controller
    const read=async()=>{
      const places:Place[]=[],looks=new Map<string,Look>()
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
          // How the shared map draws each of them: read once here, so the rows themselves need not be kept.
          let drawn:Look[]=[]
          try{drawn=hierarchyPlaces(items as unknown as ExplorerItemV1[])}catch{/* A row the map cannot read keeps its kind's plain marker. */}
          for(const look of drawn)looks.set(look.placeId,{placeId:look.placeId,parentPlaceId:look.parentPlaceId,
            name:look.name,kind:look.kind,lifecycle:look.lifecycle,sketch:look.sketch,facility:look.facility,protectionStyle:look.protectionStyle,
            disciplineMix:look.disciplineMix} as Look)
          offset+=items.length
          if(!items.length||offset>=total)break
        }
      }
      if(!signal.aborted)set({scope,...groupAtAnchors(places),looks,mixes:disciplineMixes([...looks.values()])})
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
      const zoom=map.getZoom(),view=map.getBounds(),limit=map.getMaxZoom()
      // Places without a position under an approximate guide anchor are one count at that anchor, never scattered.
      for(const {anchor,members} of positions.groups){
        if(anchor.geometry?.type!=='Point'||!view.contains(anchor.geometry.coordinates)
          ||hiddenKinds?.includes(anchor.kind)||hiddenStages?.includes(anchor.lifecycle??''))continue
        const n=members.filter(m=>zoom>=pinZoom[m.kind as PlaceKind]&&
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
      // Pins that would overlap stand as one counted marker, by the rule the place markers group by. Groups are made
      // from every pin this zoom shows, not only those in view, so panning never changes a count.
      const shown=positions.pins.filter(pin=>zoom>=pinZoom[pin.kind] && !hiddenKinds?.includes(pin.kind) &&
        !hiddenStages?.includes(pin.stage??''))
      for(const group of pinGroups(shown,zoom,collisionPartitions,Math.floor(limit))){
        if(!view.contains(group.point))continue
        const [pin]=group.pins,many=group.pins.length>1
        const el=document.createElement('button')
        el.type='button'
        el.className=many?'rx-unknown-position rx-unknown-group':'rx-unknown-position'
        // The marker itself is the one this place has everywhere else on the map: its kind's artwork, its stage, and
        // around a container the colours of the climbing it holds. The dashed ring alone says the position is unknown.
        const shown=many?groupPicture(group.pins,positions.mixes):pinPicture(pin!,positions.looks.get(pin!.id),positions.mixes)
        el.style.backgroundImage='url('+shown.url+')'
        el.dataset.marker=shown.id
        el.dataset.kind=many?'GROUP':pin!.kind
        el.title=(many?ref.current.t('{n} places','{n} locais').replace('{n}',String(group.pins.length)):pin!.name)+
          ' · '+ref.current.t('Position unknown','Posição desconhecida')
        el.setAttribute('aria-label',el.title)
        if(many)el.dataset.count=String(group.pins.length)
        el.onclick=e=>{
          e.stopPropagation()
          // A group opens where its members part; one that cannot part any further shows its first member.
          if(many&&group.splitZoom!==null&&map.getZoom()<limit-.01)
            map.easeTo({center:group.point,zoom:Math.min(limit,Math.max(group.splitZoom,map.getZoom()+1))})
          else ref.current.navigate('explore',{selected:pin!.id,search:null})
        }
        markers.push(new Marker({element:el}).setLngLat(group.point).addTo(map))
        if(markers.length>=200)break
      }
      count(markers.length)
    }
    // Boulders and cliffs are drawn from the shared artwork, which arrives once.
    let live=true
    const start=()=>{if(live){paint();map.on('moveend',paint)}}
    void loadPlaceArtwork().then(start,start)
    return ()=>{live=false;map.off('moveend',paint);clear();count(0)}
  },[map,active,positions,scope,hiddenKinds,hiddenStages,ctx.lang])
  return active&&visible>0?<span className="rx-unknown-key">{ctx.t('Dashed ring · position unknown','Anel tracejado · posição desconhecida')}</span>:null
}
