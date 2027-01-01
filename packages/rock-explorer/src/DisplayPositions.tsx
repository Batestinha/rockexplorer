import {useEffect,useMemo,useRef,useState} from 'react'
import {Marker,type Map as LibreMap} from 'maplibre-gl'
import type {Context} from '@rock/contract'
import {clusterClass,collisionPartitions} from '@topomare/rockexplorer/map/marker-collapse'
import {disciplineMixes,mixKey,parseMixKey,sumMixes,type DisciplineMix} from '@topomare/rockexplorer/map/discipline-mix'
import type {Choice} from './exploration'
import {detailedImageId,groupImageFactory,compactCount,groupArtwork,groupMarkerImage} from '@topomare/rockexplorer/map/group-artwork'
import {placeMarkerKey} from '@topomare/rockexplorer/map/presentation-registry'
import {markerDisplaySize,loadPlaceArtwork} from '@topomare/rockexplorer/map/place-artwork'
import {hierarchyPlaces,borderMembers,type ExplorerItemV1} from '@rock/map'
import {groupBorderIndex,withGroupExtents} from '@topomare/rockexplorer/map/group-borders'
import {descendantAnchors,mapHierarchyExpansion,openMapContainerIds} from '@topomare/rockexplorer/map/hierarchy'
import {mapHierarchyViewport} from '@topomare/rockexplorer/map/selection-camera'
import {completeBranches,viewportBranches,displayLevel,groupAtAnchors,pinGroups,placeKinds,pinZoom,type PlaceKind,type Place} from './positions'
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
  const [failed,fail]=useState(false)
  const [positions,set]=useState<{scope:string;revision:number;complete:boolean;places:Place[];inventory:ExplorerItemV1[];anchors:ReturnType<typeof descendantAnchors>;looks:Map<string,Look>;mixes:Map<string,DisciplineMix>}&ReturnType<typeof groupAtAnchors>>()
  const ref=useRef(ctx)
  ref.current=ctx
  const enabled=active&&map!==null&&Boolean(scope)
  const [revision,refresh]=useState(0)
  useEffect(()=>{
    const invalidate=()=>refresh(n=>n+1)
    window.addEventListener('rockdb:records-changed',invalidate)
    return ()=>window.removeEventListener('rockdb:records-changed',invalidate)
  },[])
  const [markerCount,count]=useState(0)
  useEffect(()=>{
    if(!enabled)return
    let live=true
    let controller:AbortController
    let timer:ReturnType<typeof setTimeout>
    const load=async()=>{
      controller=new AbortController()
      const {signal}=controller
      fail(false)
      const read=async(kind:PlaceKind)=>{
        const rows:ExplorerItemV1[]=[]
        let offset=0
        while(!signal.aborted){
          const q=new URLSearchParams({kind,mode:'FLAT',limit:'1500',offset:String(offset)})
          const path=new URL(browsePath('items',q,ref.current.access),location.origin)
          // Browse mode omits generated containers that the map still needs.
          path.searchParams.delete('browse')
          const {items,total}=await ref.current.request<{items:ExplorerItemV1[];total:number}>(
            path.pathname+path.search,{signal})
          rows.push(...items)
          offset+=items.length
          if(offset>=total)break
          if(!items.length)throw Error('Incomplete map inventory')
        }
        return rows
      }
      const show=(rows:ExplorerItemV1[],complete:boolean)=>{
        if(signal.aborted)return
        const drawn=hierarchyPlaces(rows)
        const looks=new Map(drawn.map(look=>[look.placeId,look]))
        const inventory=rows.filter(row=>looks.has(row.id))
        const places=inventory.map(item=>{
          const {id,kind,name,parentId,extent,geometry,lifecycle,details}=item as unknown as Place&{details?:{approximate?:boolean}}
          return {id,kind,name,parentId,extent,geometry,lifecycle,approximate:details?.approximate}
        })
        set({scope,revision,complete,places,inventory,anchors:descendantAnchors(drawn),...groupAtAnchors(places),looks,mixes:disciplineMixes(drawn)})
      }
      try{
        // Resolve the complete parent tiers together. A bounded map page can
        // now recover missing parents without waiting for every formation.
        const parents=(await Promise.all(placeKinds.slice(0,3).map(read))).flat()
        show(parents,false)
        // Keep the large formation reads serial and dotted choosers atomic.
        const formations:ExplorerItemV1[]=[]
        for(const kind of placeKinds.slice(3))formations.push(...await read(kind))
        show(parents.concat(formations),true)
      }catch{
        if(!live||signal.aborted)return
        controller.abort()
        fail(true)
        timer=setTimeout(load,30000)
      }
    }
    void load()
    return ()=>{live=false;clearTimeout(timer);controller.abort()}
  },[enabled,scope,revision])
  const current=enabled&&positions?.scope===scope&&positions.revision===revision?positions:undefined
  const catalogue=useMemo(()=>{
    if(!enabled)return items
    return completeBranches(current?viewportBranches(items,current.inventory,current.anchors):items)
  },[enabled,items,current])
  useEffect(()=>{
    if(!map||!current?.complete)return
    const positions=current
    // Open and closed by the same extents as the shared map's markers and camera: what each group holds.
    const hierarchy=withGroupExtents([...positions.looks.values()],groupBorderIndex(borderMembers(positions.inventory)))
    const expansion=mapHierarchyExpansion(hierarchy,selectedId)
    const markers:Marker[]=[]
    function clear(){while(markers.length)markers.pop()?.remove()}
    const paint=()=>{
      clear()
      const zoom=map.getZoom(),view=map.getBounds(),limit=map.getMaxZoom()
      const viewport=mapHierarchyViewport(map,hierarchy)
      const opened=openMapContainerIds(hierarchy,zoom,expansion,viewport)
      const visible=displayLevel(positions.places,place=>
        !hiddenKinds?.includes(place.kind)&&!hiddenStages?.includes(place.lifecycle??'')&&
        zoom>=(pinZoom[place.kind as PlaceKind]??0),place=>opened.has(place.id))
      for(const id of positions.anchors.keys())visible.delete(id)
      // Places without a position under a recorded point stand together at that anchor, never scattered.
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
          development:!many&&zoom>=13,...(many?{count:compactCount(places.length)}:{})},78,'unlocated:'+JSON.stringify(group.pins.map(p=>p.id)))
        el.dataset.marker=shown.id
        el.dataset.kind=many?'GROUP':place!.kind
        if(many)el.dataset.count=String(places.length)
        if(alone&&spot!.anchor)el.dataset.anchor=spot!.anchor.id
        el.title=(alone&&spot!.anchor&&many?spot!.anchor.name+' · '+ref.current.t('{n} places','{n} locais').replace('{n}',String(places.length))
          :many?ref.current.t('{n} places','{n} locais').replace('{n}',String(places.length)):place!.name)+
          ' · '+ref.current.t('Position unknown','Posição desconhecida')
        el.setAttribute('aria-label',el.title)
        // Report only the visible button's target. A group has no single owner.
        if(!many)el.dataset.unlocatedId=place!.id
        const splitZoom=()=>!alone&&map.getZoom()<limit-.01?group.splitZoom:null
        el.dataset.unlocatedAction=splitZoom()!==null?'zoom':many?'chooser':'select'
        el.onclick=e=>{
          e.stopPropagation()
          // Coincident records stay at the anchor and open in a chooser.
          const split=splitZoom()
          if(split!==null)
            map.easeTo({center:group.point,zoom:Math.min(limit,Math.max(split,map.getZoom()+1))})
          else if(many)choose(places.map(p=>({kind:'place',id:p.id,name:p.name,target:p.kind,mix:positions.looks.get(p.id)?.disciplineMix})))
          else ref.current.navigate('explore',{selected:place!.id,search:null})
        }
        markers.push(new Marker({subpixelPositioning:true,element:el,offset}).setLngLat(group.point).addTo(map))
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
  // Every region, area, sector, cliff and boulder of the catalogue, once all of it has arrived: what the borders of
  // groups are made from. Kept through a refresh and a search, so a border never shrinks to what is in view.
  const members=positions?.complete&&positions.scope===scope?positions.inventory:undefined
  return {items:catalogue,members,pending:enabled&&!current?.complete,failed:enabled&&failed,retry:()=>refresh(n=>n+1),key:current&&(markerCount>0||catalogue.some(row=>current.anchors.has(row.id)))?<span className="rx-unknown-key">{ctx.t('Dashed ring · position unknown','Anel tracejado · posição desconhecida')}</span>:null}
}
