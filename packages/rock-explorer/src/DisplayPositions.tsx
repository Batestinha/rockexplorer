import {useEffect,useRef,useState} from 'react'
import {Marker,type Map as LibreMap} from 'maplibre-gl'
import type {Context} from '@rock/contract'
import {collisionPartitions} from '@topomare/rockexplorer/map/marker-collapse'
import {disciplineMixes,mixKey,parseMixKey,sumMixes,type DisciplineMix} from '@topomare/rockexplorer/map/discipline-mix'
import {containerImageId,groupMarkerImage} from '@topomare/rockexplorer/map/group-artwork'
import {containerMarkerImage,mapMarkerImageId,markerImage,placeMarkerKey} from '@topomare/rockexplorer/map/presentation-registry'
import {loadPlaceArtwork} from '@topomare/rockexplorer/map/place-artwork'
import {hierarchyPlaces,type ExplorerItemV1} from '@rock/map'
import {groupAtAnchors,pinGroups,placeKinds,pinZoom,type PlaceKind,type Place} from './positions'
import {browsePath} from './visibility'
import {picture} from './pin-pictures'

/** What the shared map would draw a place with: its kind's artwork, its stage, and for a container the climbing it holds. */
type Look=ReturnType<typeof hierarchyPlaces>[number]
const none={BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0}
function pinPicture(pin:{id:string;kind:PlaceKind},look:Look|undefined,mixes:ReadonlyMap<string,DisciplineMix>):{id:string;url:string}{
  const stage=look?.lifecycle??'DEVELOPMENT_STARTED'
  if(pin.kind==='REGION'||pin.kind==='AREA'||pin.kind==='SECTOR'){
    // A container is ringed by the climbing it holds, as every container marker is.
    const kind=pin.kind,mix=mixes.get(pin.id),id=containerImageId(kind,stage,mix)
    return {id,url:picture(id,()=>containerMarkerImage(kind,stage,parseMixKey(mix?mixKey(mix):'none')??none))}
  }
  const key=placeMarkerKey(look??{kind:pin.kind}),id=mapMarkerImageId(key,stage)
  return {id,url:picture(id,()=>markerImage(key,stage))}
}
function groupPicture(ids:readonly string[],mixes:ReadonlyMap<string,DisciplineMix>):{id:string;url:string}{
  const key=mixKey(sumMixes(ids,mixes)),id='rx-unknown-group:'+ids.length+':'+key
  return {id,url:picture(id,()=>groupMarkerImage(ids.length,0,parseMixKey(key)??none))}
}
/** One thing the map shows for places nobody has positioned: a place scattered inside the container that holds it, or
 * every such place of an approximate guide anchor, standing together at that anchor. */
type Spot={id:string;display:[number,number];places:{id:string;kind:PlaceKind;name:string}[];anchor?:Place}
/** Where a lone anchor's places stand: beside the anchor's own marker, clear of it and of the name under it. */
const BESIDE_ANCHOR:[number,number]=[44,0]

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
      // Places without a position under an approximate guide anchor stand together at that anchor, never scattered.
      const spots:Spot[]=[]
      for(const {anchor,members} of positions.groups){
        if(anchor.geometry?.type!=='Point'||hiddenKinds?.includes(anchor.kind)||hiddenStages?.includes(anchor.lifecycle??''))continue
        const places=members.filter(m=>zoom>=pinZoom[m.kind as PlaceKind]&&
          !hiddenKinds?.includes(m.kind)&&!hiddenStages?.includes(m.lifecycle??''))
        if(!places.length)continue
        spots.push({id:'anchor:'+anchor.id,display:anchor.geometry.coordinates as [number,number],anchor,
          places:places.map(m=>({id:m.id,kind:m.kind as PlaceKind,name:m.name}))})
      }
      for(const pin of positions.pins)if(zoom>=pinZoom[pin.kind]&&!hiddenKinds?.includes(pin.kind)&&!hiddenStages?.includes(pin.stage??''))
        spots.push({id:pin.id,display:pin.display,places:[pin]})
      // Spots that would overlap stand as one counted marker, by the rule the place markers group by. Groups are made
      // from everything this zoom shows, not only what is in view, so panning never changes a count.
      for(const group of pinGroups(spots,zoom,collisionPartitions,Math.floor(limit))){
        if(!view.contains(group.point))continue
        const [spot]=group.pins,alone=group.pins.length===1,places=group.pins.flatMap(member=>member.places),many=places.length>1,[place]=places
        const el=document.createElement('button')
        el.type='button'
        el.className=many?'rx-unknown-position rx-unknown-group':'rx-unknown-position'
        // The marker itself is the one a place has everywhere else on the map: its kind's artwork, its stage, and
        // around a container or a group the colours of the climbing it holds. The dashed ring alone says the position
        // is unknown.
        const shown=many?groupPicture(places.map(member=>member.id),positions.mixes):pinPicture(place!,positions.looks.get(place!.id),positions.mixes)
        el.style.backgroundImage='url('+shown.url+')'
        el.dataset.marker=shown.id
        el.dataset.kind=many?'GROUP':place!.kind
        if(many)el.dataset.count=String(places.length)
        if(alone&&spot!.anchor)el.dataset.anchor=spot!.anchor.id
        el.title=(alone&&spot!.anchor&&many?spot!.anchor.name+' · '+ref.current.t('{n} places','{n} locais').replace('{n}',String(places.length))
          :many?ref.current.t('{n} places','{n} locais').replace('{n}',String(places.length)):place!.name)+
          ' · '+ref.current.t('Position unknown','Posição desconhecida')
        el.setAttribute('aria-label',el.title)
        el.onclick=e=>{
          e.stopPropagation()
          // A group opens where its members part. What cannot part any further shows where its places are listed: the
          // anchor that holds them, or the one place itself.
          if(!alone&&group.splitZoom!==null&&map.getZoom()<limit-.01)
            map.easeTo({center:group.point,zoom:Math.min(limit,Math.max(group.splitZoom,map.getZoom()+1))})
          else ref.current.navigate('explore',{selected:many&&spot!.anchor?spot!.anchor.id:place!.id,search:null})
        }
        markers.push(new Marker(alone&&spot!.anchor?{element:el,offset:BESIDE_ANCHOR}:{element:el}).setLngLat(group.point).addTo(map))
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
