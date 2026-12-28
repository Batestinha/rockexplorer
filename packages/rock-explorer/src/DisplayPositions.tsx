import {useEffect,useMemo,useRef,useState} from 'react'
import {Marker,type Map as LibreMap} from 'maplibre-gl'
import type {Context} from '@rock/contract'
import {clusterClass,collisionPartitions} from '@topomare/rockexplorer/map/marker-collapse'
import {disciplineMixes,mixKey,parseMixKey,sumMixes,type DisciplineMix} from '@topomare/rockexplorer/map/discipline-mix'
import type {Choice} from './exploration'
import {detailedImageId,groupImageFactory,compactCount,groupArtwork,groupMarkerImage} from '@topomare/rockexplorer/map/group-artwork'
import {placeMarkerKey} from '@topomare/rockexplorer/map/presentation-registry'
import {markerDisplaySize,loadPlaceArtwork} from '@topomare/rockexplorer/map/place-artwork'
import {hierarchyPlaces,type ExplorerItemV1} from '@rock/map'
import {isMapContainerOpen,mapHierarchyExpansion,MAP_PLACE_EXPANSION_ZOOMS} from '@topomare/rockexplorer/map/hierarchy'
import {mapHierarchyViewport} from '@topomare/rockexplorer/map/selection-camera'
import {displayLevel,groupAtAnchors,pinGroups,placeKinds,pinZoom,type PlaceKind,type Place} from './positions'
import {browsePath} from './visibility'
import {picture,paintPin,localLayout} from './pin-pictures'

/** What the shared map would draw a place with: its kind's artwork, its stage, and for a container the climbing it holds. */
type Look=ReturnType<typeof hierarchyPlaces>[number]
const none={BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0}
function pinPicture(pin:{id:string;kind:PlaceKind},look:Look|undefined,mixes:ReadonlyMap<string,DisciplineMix>,zoom:number){
  const key=placeMarkerKey(look??{kind:pin.kind})
  const mix=['REGION','AREA','SECTOR'].includes(pin.kind)?mixes.get(pin.id):look?.disciplineMix
  const id=detailedImageId(key,look?.lifecycle??'DEVELOPMENT_STARTED',zoom,false,mix)
  return {id,url:picture(id,groupImageFactory(id)!)}
}
function groupPicture(places:Spot['places'],mixes:ReadonlyMap<string,DisciplineMix>){
  const ids=places.map(p=>p.id),face=groupArtwork(places.map(p=>p.kind))
  const key=mixKey(sumMixes(ids,mixes)),id='rx-unknown-group:'+ids.length+':'+key
  return {id,url:picture(id+':'+face,()=>groupMarkerImage(ids.length,0,parseMixKey(key)??none,face))}
}
/** One thing the map shows for places nobody has positioned: a place scattered inside the container that holds it, or
 * every such place of an approximate guide anchor, standing together at that anchor. */
type Spot={id:string;display:[number,number];places:{id:string;kind:PlaceKind;name:string}[];anchor?:Place}

type Props={items:ExplorerItemV1[];selectedId?:string;choose:(choices:Choice[])=>void;ctx:Context;map:LibreMap|null;active:boolean;scope:string;hiddenKinds?:string[];hiddenStages?:string[]}

export function useDisplayPositions({items,selectedId,choose,ctx,map,active,scope,hiddenKinds,hiddenStages}:Props){
  const [positions,set]=useState<{scope:string;places:Place[];children:ExplorerItemV1[];looks:Map<string,Look>;mixes:Map<string,DisciplineMix>}&ReturnType<typeof groupAtAnchors>>()
  const ref=useRef(ctx)
  ref.current=ctx
  const enabled=active&&map!==null&&Boolean(scope)
  const [markerCount,count]=useState(0)
  useEffect(()=>{
    if(!enabled)return
    const controller=new AbortController()
    const {signal}=controller
    const read=async()=>{
      const places:Place[]=[],children:ExplorerItemV1[]=[],looks=new Map<string,Look>()
      for(const kind of placeKinds){
        let offset=0
        while(!signal.aborted){
          const q=new URLSearchParams({kind,mode:'FLAT',limit:'500',offset:String(offset)})
          const {items,total}=await ref.current.request<{items:(Place&{details?:{approximate?:boolean}})[];total:number}>(
            browsePath('items',q,ref.current.access),{signal})
          const rows=items as unknown as ExplorerItemV1[]
          const drawn=hierarchyPlaces(rows)
          const live=new Set(drawn.map(look=>look.placeId))
          for(const row of items){
            const {id,kind,name,parentId,extent,geometry,lifecycle}=row
            if(!live.has(id))continue
            places.push({id,kind,name,parentId,extent,geometry,lifecycle,approximate:row.details?.approximate})
          }
          // Supply coordinate-free children when a viewport read contains only
          // their parent. This lets the normal marker count and open the branch.
          children.push(...rows.filter(row=>live.has(row.id)&&!row.geometry&&!row.extent&&
            (row.kind==='AREA'||row.kind==='SECTOR')))
          for(const look of drawn)looks.set(look.placeId,look)
          offset+=items.length
          if(!items.length||offset>=total)break
        }
      }
      if(!signal.aborted)set({scope,places,children,...groupAtAnchors(places),looks,mixes:disciplineMixes([...looks.values()])})
    }
    const timer=setTimeout(()=>void read().catch(()=>{if(!signal.aborted)set(undefined)}),1100)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[enabled,scope])
  const current=enabled&&positions?.scope===scope?positions:undefined
  const catalogue=useMemo(()=>{
    if(!current?.children.length)return items
    const ids=new Set(items.map(item=>item.id))
    const extra=current.children.filter(row=>row.parentId && ids.has(row.parentId) && !ids.has(row.id))
    return extra.length?[...items,...extra]:items
  },[items,current])
  useEffect(()=>{
    if(!map||!current)return
    const positions=current
    const hierarchy=[...positions.looks.values()]
    const expansion=mapHierarchyExpansion(hierarchy,selectedId)
    const opened=expansion&&new Set(expansion.openContainerIds)
    const markers:Marker[]=[]
    function clear(){while(markers.length)markers.pop()?.remove()}
    const paint=()=>{
      clear()
      const zoom=map.getZoom(),view=map.getBounds(),limit=map.getMaxZoom()
      const viewport=mapHierarchyViewport(map,hierarchy)
      const visible=displayLevel(positions.places,place=>
        !hiddenKinds?.includes(place.kind)&&!hiddenStages?.includes(place.lifecycle??'')&&
        zoom>=(pinZoom[place.kind as PlaceKind]??0),
      place=>{
        const look=positions.looks.get(place.id)
        if(!look)return false
        // The shared renderer skips a point-less area. A dotted area has
        // its own browsing step, using the normal fallback for a point marker.
        if(look.kind==='AREA'&&!look.labelPoint&&!look.footprint&&!look.openingBounds)
          return opened?opened.has(place.id):zoom>MAP_PLACE_EXPANSION_ZOOMS.AREA
        return isMapContainerOpen(look,zoom,opened,viewport,expansion?.selectedBoulder)
      })
      // Places without a position under an approximate guide anchor stand together at that anchor, never scattered.
      const spots:Spot[]=[]
      for(const {anchor,members} of positions.groups){
        if(anchor.geometry?.type!=='Point'||hiddenKinds?.includes(anchor.kind)||hiddenStages?.includes(anchor.lifecycle??''))continue
        const places=members.filter(m=>visible.has(m.id))
        if(!places.length)continue
        for(const bucket of new Set(places.map(m=>clusterClass(m.kind)))){
          spots.push({id:'anchor:'+anchor.id+':'+bucket,display:anchor.geometry.coordinates as [number,number],anchor,
            places:places.filter(m=>clusterClass(m.kind)===bucket).map(m=>({id:m.id,kind:m.kind as PlaceKind,name:m.name}))})
        }
      }
      for(const pin of positions.pins)if(visible.has(pin.id))
        spots.push({id:pin.id,display:pin.display,places:[pin]})
      // Spots that would overlap stand as one counted marker, by the rule the place markers group by. Groups are made
      // from everything this zoom shows, not only what is in view, so panning never changes a count.
      const layout=localLayout(map)
      for(const group of pinGroups(spots,zoom,collisionPartitions,Math.floor(limit),s=>clusterClass(s.places[0]!.kind))){
        if(!view.contains(group.point))continue
        const [spot]=group.pins,alone=group.pins.length===1,places=group.pins.flatMap(member=>member.places),many=places.length>1,[place]=places
        const el=document.createElement('button')
        el.type='button'
        el.className=many?'rx-unknown-position rx-unknown-group':'rx-unknown-position'
        // The marker itself is the one a place has everywhere else on the map: its kind's artwork, its stage, and
        // around a container or a group the colours of the climbing it holds. The dashed ring alone says the position
        // is unknown.
        const shown=many?groupPicture(places,positions.mixes):pinPicture(place!,positions.looks.get(place!.id),positions.mixes,zoom)
        const size=Math.max(40,markerDisplaySize(zoom))
        paintPin(el,shown.url,size)
        const offset=layout.reserve(map.project(group.point),{size,radius:25,status:false,
          development:!many&&zoom>=13,...(many?{count:compactCount(places.length)}:{})},78)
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
          // Coincident records stay at the anchor and open in a chooser.
          if(!alone&&group.splitZoom!==null&&map.getZoom()<limit-.01)
            map.easeTo({center:group.point,zoom:Math.min(limit,Math.max(group.splitZoom,map.getZoom()+1))})
          else if(many)choose(places.map(p=>({kind:'place',id:p.id,name:p.name,target:p.kind,mix:positions.looks.get(p.id)?.disciplineMix})))
          else ref.current.navigate('explore',{selected:place!.id,search:null})
        }
        markers.push(new Marker({element:el,offset}).setLngLat(group.point).addTo(map))
        if(markers.length>=200)break
      }
      count(markers.length)
    }
    // Boulders and cliffs are drawn from the shared artwork, which arrives once.
    let live=true
    const start=()=>{if(live){paint();map.on('moveend',paint);map.on('resize',paint)}}
    void loadPlaceArtwork().then(start,start)
    return ()=>{live=false;map.off('moveend',paint);map.off('resize',paint);clear();count(0)}
  },[map,current,selectedId,hiddenKinds,hiddenStages,ctx.lang,choose])
  return {items:catalogue,key:current&&markerCount>0?<span className="rx-unknown-key">{ctx.t('Dashed ring · position unknown','Anel tracejado · posição desconhecida')}</span>:null}
}
