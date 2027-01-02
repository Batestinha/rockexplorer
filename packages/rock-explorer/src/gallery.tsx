import {SegmentLegend,SegmentOverlay} from './SegmentTopo'
import {ObjectIcon} from '@topomare/rockexplorer/ObjectIcon'
import {GuideOverlay} from './GuideOverlay'
import {mapGroups} from './map-groups'
import {toneQuery} from './photo-tone'
import { createContext, useContext, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, DialogPanel, Segmented } from '@topomare/ui'
import { ChevronLeft, ChevronRight, Expand, ImageOff, Pencil, ZoomIn, ZoomOut } from 'lucide-react'
import type { Context } from '@rock/contract'
import { depicted, groupOriginal, type GuideActions } from './guide'
import { Mark, RouteFacts } from './entries'
import { grade, isClimb, label, marked, useRead, type Entry, type Item, type PageData } from './records'

import { climbNotes, legendPath, type Note } from './legend'
import { linkedTopo, topoKey, type TopoChoice } from './album'
import { climbPlate, markedView, guideKey, pairedOriginal, fullFrames, originalFallback, printedPhoto, printedMembers, printedNumber, guideAlbum, guidePlace, placeMapViews, photos, photoPanels, splitPhoto, preferPanels, linkedSheet, coversNumbering, sameNumbering, type Slide, type Sheet } from './album'

function needsArtworkLabel(m:Slide){
  return m.artworkPurpose==='ROUTE_DIAGRAM'||m.artworkPurpose==='HISTORICAL'
}

function mapPurpose(image: Slide,t: Context['t']) {
  switch(image.artworkPurpose??image.source?.purpose){
    case 'ROUTE_DIAGRAM': return t('Route diagram','Esquema de vias')
    case 'HISTORICAL': return t('Historical reference','Referência histórica')
    case 'ACCESS_DRAWING': return t('Access illustration','Ilustração de acesso')
    case 'OVERVIEW': return t('Geographic overview','Enquadramento geográfico')
    default: return undefined
  }
}

function webCaption(image:Slide,t:Context['t']){
  const source=image.source
  if(source?.role!=='WEB'||!source.web)return
  const purpose=mapPurpose(image,t)
  const {gallery,entry,variant}=source.web
  return [purpose,t('Gallery','Galeria')+' '+gallery,t('Entry','Entrada')+' '+entry,
    variant==='original'?t('Original','Original'):t('Indexed JPEG','JPEG indexado')].filter(Boolean).join(' · ')
}

function mapNotice(image:Slide,t:Context['t']){
  if(image.artworkPurpose==='ROUTE_DIAGRAM')return t('For identifying climbing lines.','Para identificar as linhas de escalada.')
  if(image.artworkPurpose==='HISTORICAL'||image.source?.role==='WEB')return t('Archive image. Current access and safety are unverified.','Imagem de arquivo. Acesso atual e segurança por verificar.')
  return t('Guide illustration. Paths shown here may be unverified.','Ilustração do guia. Os caminhos assinalados podem estar por verificar.')
}

function inspect(img: HTMLImageElement, image: Slide): Sheet {
  const width=img.naturalWidth, height=img.naturalHeight
  const scale=Math.min(1,600/Math.max(width,height))
  const canvas=document.createElement('canvas')
  canvas.width=Math.round(width*scale)
  canvas.height=Math.round(height*scale)
  const c=canvas.getContext('2d')
  if (!c || !canvas.width || !canvas.height) return {width,height,panels:[]}
  c.drawImage(img,0,0,canvas.width,canvas.height)
  const pixels=c.getImageData(0,0,canvas.width,canvas.height)
  return {width,height,panels:photoPanels(pixels.data,canvas.width,canvas.height,image.publication?.routes.map(r=>r.color))}
}

// Key this component by the requested URL. A cover, a lazy panel and a
// lightbox can share bytes without sharing a loaded, decoded image element.
function GuideArtwork({image,loadingLabel,onFailure,onDecoded,children}:{
  image:React.ImgHTMLAttributes<HTMLImageElement>;loadingLabel?:string
  onFailure:()=>void;onDecoded?:(img:HTMLImageElement)=>void;children:React.ReactNode
}){
  const [ready,setReady]=useState(false)
  async function loaded(img:HTMLImageElement){
    try {
      await img.decode()
    } catch {
      if(img.isConnected)onFailure()
      return
    }
    if(!img.isConnected)return
    if(!img.complete || !img.naturalWidth || !img.naturalHeight || img.currentSrc!==img.src){
      onFailure()
      return
    }
    onDecoded?.(img)
    setReady(true)
  }
  return <>
    <img {...image} aria-busy={!ready} onLoad={event=>void loaded(event.currentTarget)} onError={onFailure}/>
    {ready ? children : loadingLabel && <span className="rx-artwork-loading">{loadingLabel}</span>}
  </>
}

// Inspect only a requested image. Never download the rest of the gallery to
// decide what to show, or save additional copies outside the offline vault.
function useAlbum(item: Item, rows?: Item[], preview?: Context['originalPreview'], panels?: Slide[], overview?: Slide[]) {
  const [sheets, setSheets] = useState<Map<string,Sheet>>(()=>new Map())
  const [failed, setFailed] = useState<Set<string>>(()=>new Set())
  // Keep the slot of a broken render. Removing it here would change the
  // ordering and can silently jump to the next viewpoint of the same climb.
  const [unloaded,setUnloaded]=useState<Map<string,string>>(()=>new Map())
  const excluded=new Set(failed)
  for(const [render,original] of unloaded) if(failed.has(original)) excluded.add(render)
  let available = overview ? overview.filter(m=>!excluded.has(m.sha256!)) : rows ? guideAlbum(item,rows,excluded) : photos(item,excluded)
  if(panels?.length){
    // Reuse sector-only crops. A boulder's own detail can add reviewed pairings
    // absent from the summary, so keep its resolved versions of local photos.
    const extra=panels.filter(m=>!excluded.has(m.sha256!)&&!item.media.some(local=>local.sha256===m.sha256)
      && !available.some(local=>local.layer&&m.replaces?.includes(local.sha256!)))
    const covered=new Set(extra.flatMap(m=>m.replaces??[]))
    available=[...extra,...available.filter(m=>m.documentaryPhoto||!covered.has(m.sha256!))]
  }
  const documentary=available.filter(m=>m.documentaryPhoto)
  const gallery=available.filter(m=>!m.documentaryPhoto)
  const views = groupOriginal(item,preview ? fullFrames(item,gallery,failed) : gallery)
  const media = preferPanels(views.flatMap(m => {
    const sheet = m.inspect && sheets.get(m.sha256!)
    return sheet ? splitPhoto(item,m,sheet) : [m]
  })).map(m=>unloaded.has(m.sha256!) ? pairedOriginal(m) ?? m : m)
  const [measured,setMeasured]=useState<Map<string,[number,number]>>(()=>new Map())
  const [unavailable,setUnavailable]=useState<Set<string>>(()=>new Set())
  function tone(image:Slide){
    // Detect panel boundaries and route positions only on the source pixels.
    if(unavailable.has(image.sha256!) || (image.inspect && sheets.get(image.sha256!)?.panels.length!==0))return ''
    return toneQuery(image)
  }
  function render(image: Slide, alt: string, thumbnail=false, enhanced=true, active?:string, loadingLabel?:string) {
    const hash=image.sha256!, sheet=image.size ? {width:image.size[0],height:image.size[1]} : sheets.get(hash)
    const layer=image.layer && image.crop && image.size && image.background && !failed.has(image.background.sha256!) ? image.layer : undefined
    const src=layer?image.background!.sha256!:hash
    const pending=image.inspect && !sheet
    const dimensions=measured.get(hash)
    const registered=image.segmentFrame&&dimensions&&dimensions[0]===image.segmentFrame.size[0]&&dimensions[1]===image.segmentFrame.size[1]
    const box=image.segmentFrame&&dimensions&&!registered?undefined:image.crop
    const raster=image.frame?.raster
    const query=enhanced&&!layer?tone(image):''
    const url=raster && preview ? preview(raster) : '/api/v1/explorer/media/'+src+query
    const attributes:React.ImgHTMLAttributes<HTMLImageElement>={
      src:url,alt,loading:thumbnail?'lazy':'eager',decoding:'async',
      style:box?{position:'absolute',width:(100/box.width)+'%',height:(100/box.height)+'%',
        left:(-100*box.x/box.width)+'%',top:(-100*box.y/box.height)+'%',maxWidth:'none',maxHeight:'none'}
        :pending?{visibility:'hidden'}:undefined
    }
    function onFailure(){
      if(query){setUnavailable(current=>new Set(current).add(hash));return}
      if(layer && image.background?.id.startsWith('guide-frame:')){
        setFailed(current=>new Set(current).add(src))
        return
      }
      const original=image.originalPhoto?.sha256
      if(original && original!==hash && !raster)setUnloaded(current=>new Map(current).set(hash,original))
      else setFailed(current=>new Set(current).add(raster ?? hash))
    }
    const img=<img key={raster ?? src+query} {...attributes} onError={onFailure}
      onLoad={pending?event=>{
        const measured=inspect(event.currentTarget,image)
        setSheets(current=>new Map(current).set(hash,measured))
      }:undefined} />
    if(image.segmentFrame&&dimensions&&!registered)return <span data-segment-mismatch="true">{img}</span>
    if (!box || !sheet) return img
    const ratio=sheet.width*box.width/(sheet.height*box.height)
    return <span className="rx-frame" style={{aspectRatio:ratio,maxWidth:'min(100%, calc(var(--rx-fit-height, 60dvh) * '+ratio+'))'}}>
      {layer ? <GuideArtwork key={url} image={attributes} loadingLabel={loadingLabel} onFailure={onFailure}>
        <GuideOverlay lines={layer} crop={box} size={image.size!} active={active}/>
      </GuideArtwork> : image.segmentFrame ?
        <GuideArtwork key={url} image={attributes} loadingLabel={loadingLabel} onFailure={onFailure}
          onDecoded={img=>{
            if(!dimensions)setMeasured(current=>new Map(current).set(hash,[img.naturalWidth,img.naturalHeight]))
          }}>
          {registered && <SegmentOverlay frame={image.segmentFrame} active={active}/>}
        </GuideArtwork> : img}
    </span>
  }
  return {documentary,media,render,tone,measured,failed:new Set([...failed,...unloaded.keys()]),sheets,retry:()=>{setUnavailable(new Set());setFailed(new Set());setUnloaded(new Map())}}
}

// Reader links are book entry points and may open on a different formation.
// Only owner media can open this place's overview. No book or page guessing.
// The importer appends this exact suffix to a PDF citation. Present the
// structured sheet once. Never infer purpose or printed numbers from text.
function mapAttribution(m:Slide,attribution=m.attribution){
  const s=m.source
  if(m.kind!=='SOURCE_MAP'||!s?.page||s.role==='WEB'||m.pages&&!s.joinedPages)return attribution
  const suffix=' · PDF p. '+(s.joinedPages?.join('–')??s.page)
  return attribution?.endsWith(suffix)?attribution.slice(0,-suffix.length):attribution
}

function mapPagination(m:Slide,t:Context['t']){
  const s=m.source
  const folio=s?.printedPage??m.mapDisplay?.folio
  const sheets=s?.joinedPages ?? m.pages ?? (s?.page?[s.page]:[])
  // A figure's printedPage identifies only its first leaf. Page offsets
  // are not constant across inserts, covers and chapter extractions.
  return [sheets.length?'PDF '+sheets.join('–'):null,
    folio&&t('Printed page','Página impressa')+' '+folio].filter(Boolean).join(' · ')
}

export function PlaceMaps({ctx,item}:{ctx:Context;item:Item}) {
  const {t}=ctx
  const views=placeMapViews(item)
  const [index,setIndex]=useState<number>()
  const [cropId,setCropId]=useState<string>()
  const [zoom,setZoom]=useState(false)
  const [failed,setFailed]=useState(false)
  function select(next?:number,crop?:string){
    setZoom(false)
    setFailed(false)
    setCropId(crop)
    setIndex(next)
  }
  if (!views.length) return ctx.openOriginal && item.details.originals?.length
    ? <small>{t('No map assigned to this place. Related pages may show other formations.',
        'Sem mapa atribuído a este local. As páginas relacionadas podem mostrar outras formações.')}</small>
    : null
  const groups=mapGroups(item,views)
  const group=index===undefined?undefined:groups.get(views[index]?.id)
  const artwork=views.some(needsArtworkLabel)
  const groupName=(n:number)=>(artwork?t('Artwork','Ilustração'):t('Map','Mapa'))+' '+n
  const figureName=(m:Slide)=>m.source?.joinedPages?t('Joined figure','Figura unida'):t('Figure','Figura')
  const title=artwork?t('Original guide artwork','Ilustrações originais do guia'):t('Original guide map','Mapa original do guia')
  const selected=index===undefined?undefined:views[index]
  const crop=selected?.catalogueCrop
  const alternate=!!crop&&crop.id===cropId
  const image=alternate?crop:selected
  function caption(m:Slide) {
    const s=m.source
    const web=webCaption(m,t)
    if(web)return [web, m.attribution].filter(Boolean).join(' · ')
    const figure=s?.role==='FIGURE'||m.pages
    const role=m===crop?t('Catalogue crop','Recorte do catálogo'):s?.joinedPages?t('Joined figure','Figura unida'):figure?t('Figure','Figura'):s?.role==='PAGE'?t('Full page','Página inteira'):t('Guide map','Mapa do guia')
    const rendition=m.mapDisplay?.verifiedRendition&&t('Same figure','Mesma figura')
    return [mapPurpose(m,t), mapAttribution(m), role,rendition,mapPagination(m,t)].filter(Boolean).join(' · ')
  }
  function context(m:Slide,i:number){
    const linked=groups.get(views[i].id)
    if(!linked)return caption(m)
    const joined=linked.figure.source?.joinedPages
    const parent=m.source?.role==='PAGE'&&figureName(linked.figure)+(joined?' (PDF '+joined.join('–')+')':'')
    return [groupName(linked.number),parent,caption(m)].filter(Boolean).join(' · ')
  }
  return <div className="rx-actions">
    <Button icon={<Expand />} onClick={()=>select(0)}>{title}</Button>
    {image && index!==undefined && <DialogPanel open unmountOnClose className="rx-media-dialog" width="100vw" title={title+' · '+item.name}
      closable={false} onDismiss={()=>select()} actions={<>
        <Button flat icon={zoom?<ZoomOut/>:<ZoomIn/>} aria-label={zoom?t('Fit','Ajustar'):t('Zoom','Ampliar')} onClick={()=>setZoom(!zoom)} />
        <Button onClick={()=>select()}>{t('Close','Fechar')}</Button>
      </>}>
      {group&&<div className="rx-map-group" role="group" aria-label={groupName(group.number)} data-map-id={group.mapId}>
        <strong>{groupName(group.number)}</strong>
        {group.members.map(m=>{
          const i=views.indexOf(m)
          const role=m===group.figure?figureName(m):t('Full page','Página inteira')
          return <Button key={m.id} size="small" aria-pressed={i===index} title={context(m,i)}
            data-view={i+1} data-reference={m.id} data-asset={m.assetId} data-role={m.source?.role}
            onClick={()=>select(i)}>{role} · {mapPagination(m,t)}</Button>
        })}
      </div>}
      {views.length>1 ? <label className="rx-ink-select rx-map-select">{artwork?t('Artwork view','Vista da ilustração'):t('Map view','Vista do mapa')}
        <select value={index} onChange={e=>select(Number(e.target.value))}
          onKeyDown={e=>{
            // Cancel the open picker first. The next Escape dismisses the map.
            if(e.key==='Escape'&&CSS.supports('selector(:open)')&&e.currentTarget.matches(':open'))e.stopPropagation()
          }}>
          {views.map((view,i)=><option key={view.id} value={i}>{i+1} / {views.length} · {context(view,i)}</option>)}
        </select>
        <span className="rx-map-caption" aria-hidden="true">{index+1} / {views.length} · {context(image,index)}</span>
      </label> : <strong className="rx-map-caption">{caption(image)}</strong>}
      {crop&&<Button flat className="rx-map-crop" aria-pressed={alternate}
        onClick={()=>select(index,alternate?undefined:crop.id)}>
        {t('Catalogue crop','Recorte do catálogo')}
      </Button>}
      {failed ? <div role="alert">{t('Image unavailable','Imagem indisponível')}
        <Button onClick={()=>select(index,cropId)}>{t('Retry','Repetir')}</Button></div>
        : <div key={image.id} className="rx-lightbox" data-zoom={zoom} tabIndex={0}>
          <img data-map-finding={image.mapDisplay?.finding} data-map-preferred={image.mapDisplay?.preferred}
            data-map-rendition={image.mapDisplay?.verifiedRendition} data-map-reference={image.id}
            alt={context(image,index)+' · '+item.name} src={'/api/v1/explorer/media/'+image.sha256} onError={()=>setFailed(true)}/>
        </div>}
      <p className="rx-dim">{mapNotice(image,t)}</p>
    </DialogPanel>}
  </div>
}

export function Cover({item,fallback}:{item:Item;fallback:React.ReactNode}) {
  const {media,render}=useAlbum(item)
  return media[0] ? render(media[0],'',true) : fallback
}

type Route = {climbId:string; number?:string|number; color:string}

const TopoNavigation=createContext<{choice:TopoChoice|undefined;choose:(choice:TopoChoice)=>void}|null>(null)

export function TopoNavigationScope({selected,scope,children}:{selected:string|null;scope:string;children:React.ReactNode}) {
  const [choice,setChoice]=useState<TopoChoice & {scope:string}>()
  useLayoutEffect(()=>{
    setChoice(current=>current?.target===selected && current.scope===scope?current:undefined)
  },[selected,scope])
  return <TopoNavigation.Provider value={{choice:choice?.scope===scope?choice:undefined,
    choose:next=>setChoice({...next,scope})}}>{children}</TopoNavigation.Provider>
}

// The mounted inline row owns resolution of the exact mark and climb. Only
// mirror its text in this figure's dialog. Never duplicate controls or fetch
// a second legend, and drop the selection if that row leaves the current view.
const FigureSelection=createContext<{active:string;focus:(id?:string)=>void;title:HTMLSpanElement|null;follow:(target:string)=>void}|null>(null)

function LegendRow({ctx, image, item, route, note, lookup,highlighted}: {
  ctx: Context; image?: Slide; item: Item; route: Route; note?: Note | undefined; lookup: boolean; highlighted?:boolean
}) {
  const { t, navigate } = ctx
  const selection=useContext(FigureSelection)
  const id = route.climbId
  // A large cliff can have more climbs than the first page. Only request
  // missing climbs in the visible panel, never every image on a guide sheet.
  const extra = useRead<Item>(ctx, lookup && !note ? '/v1/explorer/detail?' + new URLSearchParams({id}) : null)
  const record = note ?? (extra.data?.id === id ? extra.data : undefined)
  const part = image?.presentation?.routes.find(value => value.problemId === id)
  const number = image?.layer?.find(l=>l.climbId===id)?.label ?? (image?.rock !== undefined ? route.number : part?.label || route.number)
  const unnamed=record?.kind==='ROUTE' && number && record.name==='Unnamed climb · '+number
  const name=unnamed ? t('Unnamed route','Via sem nome') : record?.name || part?.name || t('Climb','Escalada')
  const context=(record && 'details' in record ? (record as Item).details.routeContext : undefined)??item.details.childFacts?.[id]?.routeContext
  const difficulty = context?.noUnconditionalGrade?null:part?.grade ?? (record && 'details' in record ? grade(record as Item) : (record as Entry|undefined)?.grade)
  const edit = ctx.development && ctx.access.development && ctx.access.actions.includes('rockdev.curate')
  const editLabel = t('Edit description','Editar descrição') + ' · ' + (number ? number+' · ' : '') + name
  const [expanded,expand]=useState(false)
  const inline=item.kind==='BOULDER' && (!record?.kind||record.kind==='PROBLEM') && ctx.renderProblem
  const entry=record && 'kind' in record ? record as Entry : undefined
  return <li className="rx-legend-row">
    {selection?.title && selection.active===id && createPortal(<>
      <strong>{number!=null && number+' · '}{name}{entry&&marked(entry,'name')&&<Mark t={t}/>}</strong>
      {difficulty && <strong className="rx-grade">{difficulty}{entry&&marked(entry,'grade')&&<Mark t={t}/>}</strong>}
      <RouteFacts context={context} entry={entry} t={t}/>
    </>,selection.title)}
    <button className="rx-row" type="button" aria-current={id === item.id || undefined}
      aria-expanded={inline?expanded:undefined}
      onClick={event => {
        if(!inline){
          if(id!==item.id){
            selection?.follow(id)
            navigate('explore',{selected:id})
          }
          return
        }
        if(expanded && event.currentTarget.parentElement?.querySelector('[data-unsaved=true]') &&
           !window.confirm(t('Discard unsaved changes?', 'Descartar alterações por guardar?')))return
        selection?.focus(expanded?undefined:id)
        expand(!expanded)
      }}>
      {number!=null && <strong className="rx-num" style={image?.layer && (highlighted||id===item.id) ? {background:'#fff46b',borderColor:'#161819',color:'#141414'} : {borderColor:route.color}}>{number}</strong>}
      <span className="rx-entry">
        <span className="rx-legend-title"><ObjectIcon context="type" kind={record?.kind ?? 'CLIMB'}/><strong>{name}{entry&&marked(entry,'name')&&<Mark t={t}/>}</strong>{difficulty && <strong className="rx-grade">{difficulty}{entry&&marked(entry,'grade')&&<Mark t={t}/>}</strong>}</span>
        <RouteFacts context={context} entry={entry} t={t}/>
        {/* A climb's description always reads in its row, also on a record whose directions are withheld: it says how
            the climb goes, not how to get there (user, 2027-01-01). No fold and no second column beside the name. */}
        {record?.description && <span className="rx-description">{record.description}</span>}
      </span>
    </button>
    {edit && <Button flat icon={<Pencil />} title={editLabel} aria-label={editLabel}
      onClick={() => navigate('edit',{selected:id})} />}
    {expanded && inline && <div className="rx-inline">{inline(id,record?.description)}</div>}
  </li>
}

function PrintedProblem({ctx,item,holder,image,rock,id}:{
  ctx:Context; item:Item; holder:Item; image:Slide; rock:string; id:string
}) {
  const other=useRead<Item>(ctx,id===item.id ? null : '/v1/explorer/detail?'+new URLSearchParams({id}),{acrossRefresh:true})
  const problem=id===item.id ? item : other.data
  const number=printedNumber(problem,rock,image,holder)
  if (other.failed) return <li><Button flat onClick={other.retry}>{ctx.t('Retry climb','Repetir escalada')}</Button></li>
  if (problem?.id!==id || (!number && (problem.parentId!==rock || item.kind!=='BOULDER'))) return null
  return <LegendRow ctx={ctx} item={item} image={image} note={problem} lookup={false}
    route={{climbId:id,number,color:'currentColor'}} />
}

function PrintedLegend({ctx,item,image}:{ctx:Context;item:Item;image:Slide}) {
  const rock=image.rock ?? (isClimb(item.kind) ? item.parentId : item.id)
  // Fetch a child rock only for slides inherited from its gallery.
  const owner=useRead<Item>(ctx,image.rock && image.rock!==item.id ? '/v1/explorer/detail?'+new URLSearchParams({id:image.rock}) : null)
  const holder=image.rock && image.rock!==item.id ? owner.data : item
  if (owner.failed) return <Button flat onClick={owner.retry}>{ctx.t('Retry photo','Repetir foto')}</Button>
  if (!rock || !holder || (image.rock && image.rock!==item.id && (holder.id!==rock || holder.parentId!==item.id))) return null
  const ids=printedMembers(holder,image).filter(id=>!image.segmentFrame?.routes.includes(id))
  return ids.length ? <ol className="rx-group">{ids.map(id=>
    <PrintedProblem key={id} ctx={ctx} item={item} holder={holder} image={image} rock={rock} id={id} />)}</ol> : null
}

type GalleryProps={ctx:Context;item:Item;rows?:Item[];panels?:Slide[];overview?:Slide[];guide?:GuideActions;childrenHere?:Entry[]}
export function Gallery({ctx,item,rows=[],panels,overview,guide,childrenHere}:GalleryProps) {
  const {t}=ctx
  const stack=item.kind==='BOULDER'||item.kind==='SECTOR'
  const album=useAlbum(item,guidePlace(item)?rows:undefined,ctx.originalPreview,panels,overview)
  const {media:all,failed,retry}=album
  const [section,setSection]=useState<'maps'|'photos'>('maps')
  const maps=all.filter(m=>m.kind==='SOURCE_MAP')
  const frames=all.filter(m=>m.kind!=='SOURCE_MAP')
  const tabs=!stack && guidePlace(item) && maps.length>0 && frames.length>0
  const media=tabs ? (section==='maps'?maps:frames) : all
  const [showPhotos,setShowPhotos] = useState(false)
  const [broken,setBroken] = useState<string>()
  // A reader reference without a bound mark is still reachable from
  // detail. Never pick its first page as the selected climb's picture.
  const original = !isClimb(item.kind) && !album.documentary.length && ctx.openOriginal && ctx.originalPreview ? originalFallback(item,media) : undefined
  const preview = original?.raster && original.raster !== broken && ctx.originalPreview?.(original.raster)
  const showingOriginal = !!preview && (!showPhotos || !media.length) && (!panels || !media.length)
  const incoming=linkedTopo(item,media,useContext(TopoNavigation)?.choice)
  const [position,setPosition]=useState(incoming?.index??0)
  const index=Math.min(position,media.length-1)
  const linked=new Set(showingOriginal?[]:media.flatMap(m=>depicted(item,m)))
  const parent=isClimb(item.kind)?item.parentId:item.id
  const needNotes=!showingOriginal&&!rows.length&&!guidePlace(item)&&media.some(m=>depicted(item,m).some(id=>id!==item.id))
  const siblings=useRead<PageData>(ctx,needNotes&&parent?legendPath(parent):null,{acrossRefresh:true})
  const remaining=item.kind==='BOULDER' ? (childrenHere??item.view?.children??rows)
    .filter(row=>row.kind==='PROBLEM'&&!linked.has(row.id)) : []
  const unmatched=remaining.length>0&&<section>
    <h3>{linked.size?t('Other problems','Outros problemas'):t('Problems','Problemas')}</h3>
    <ol className="rx-group">{remaining.map(row=><LegendRow key={row.id} ctx={ctx} item={item}
      route={{climbId:row.id,color:'currentColor'}} note={rows.find(r=>r.id===row.id)??{...row,description:'description' in row?String(row.description):''}} lookup={false}/>)}</ol>
  </section>
  const toggle = !panels && preview && media.length > 0 && <Segmented<'original'|'photos'> size="small"
    aria-label={t('Topo and photos','Croqui e fotos')} value={showPhotos?'photos':'original'}
    options={[{value:'original',label:t('Guide','Guia')},{value:'photos',label:t('Photos','Fotos')+' ('+media.length+')'}]}
    onChange={value=>setShowPhotos(value==='photos')} />
  if (showingOriginal && preview && original) {
    const title = original.section ? t('Sector gallery','Galeria do setor')+' · '+original.section : t('Guide reference','Referência do guia')
    return <>{toggle}<figure className="rx-gallery">
      <button className="rx-original" type="button" aria-label={t('Open in reader','Abrir no leitor')+' · '+original.title}
        onClick={()=>ctx.openOriginal?.(original.book,original.page)}>
        <img src={preview} alt={title+' · '+item.name} decoding="async" onError={()=>setBroken(original.raster)} />
      </button>
      <figcaption><div className="rx-caption"><strong>{title}</strong>
        <Button flat icon={<Expand />} aria-label={t('Enlarge','Ampliar')}
          onClick={()=>ctx.openOriginal?.(original.book,original.page)} />
      </div><small>{original.title}</small></figcaption>
    </figure>{unmatched}</>
  }
  return <>{toggle}
    {isClimb(item.kind)&&!media.some(m=>markedView(item,m))&&failed.size===0&&
      <p className="rx-dim">{t('No linked topo for this climb','Sem croqui associado a esta escalada')}</p>}
    {tabs && <Segmented<'maps'|'photos'> size="small" aria-label={t('Guide images','Imagens do guia')}
      value={section} options={[
        {value:'maps',label:(maps.some(needsArtworkLabel)?t('Artwork','Ilustrações'):t('Maps','Mapas'))+' ('+maps.length+')'},
        {value:'photos',label:t('Photos','Fotos')+' ('+frames.length+')'}
      ]} onChange={value=>{setSection(value);setPosition(0)}} />}
    {(failed.size>0 || broken) && <div className="rx-missing">
      <ImageOff aria-hidden/>{t('Image unavailable','Imagem indisponível')}
      <Button onClick={()=>{setBroken(undefined);retry()}}>{t('Retry','Repetir')}</Button>
    </div>}
    {(stack?media:media.slice(index,index+1)).map(current=>
      <Photo key={stack?JSON.stringify([current.id,current.sha256,current.background?.sha256,current.crop,current.segmentFrame?.version,current.rock]):section}
        initialOriginal={incoming?.index===index?incoming.original:undefined}
        {...{ctx,item,rows,guide,album,current,index,stack,setPosition,siblings,count:media.length}}/>)}
    {unmatched}
    {album.documentary.map(current=><Photo key={'documentary-'+current.id}
      {...{ctx,item,rows,guide,album,current,index:0,stack:true,setPosition,siblings,count:1}} />)}
  </>
}

function Photo({ctx,item,rows,guide,album,current,index,stack,setPosition,siblings,count,initialOriginal}:{
  initialOriginal?:string|undefined
  ctx:Context;item:Item;rows:Item[];guide?:GuideActions;album:ReturnType<typeof useAlbum>
  current:Slide;index:number;count:number;stack:boolean;setPosition:(n:number)=>void;siblings:ReturnType<typeof useRead<PageData>>
}){
  const {t}=ctx
  const {render,failed,sheets}=album
  const originalLabel=t('Original topo','Croqui original')
  const [large, setLarge] = useState(false)
  const [zoom, setZoom] = useState(false)
  const link = linkedSheet(item,current)
  const child = useRead<Item>(ctx, link ? '/v1/explorer/detail?' + new URLSearchParams({id:link.id}) : null)
  const replacement = link && child.data?.id === link.id && child.data.parentId === item.id
    ? photos(child.data,failed).find(m=>m.cleaned && m.publication?.photoSha256 === link.sha256 && coversNumbering(current,m))
    : undefined
  const sheet = replacement && sheets.get(replacement.sha256!)
  const navigation=useContext(TopoNavigation)
  const [natural,setNatural]=useState(false)
  const selected = replacement && sheet
    ? splitPhoto(item,replacement,sheet).find(m=>sameNumbering(m,current)) ?? current
    : replacement ?? current
  const [focused,setFocused]=useState<string>()
  const [title,setTitle]=useState<HTMLSpanElement|null>(null)
  const key=JSON.stringify([item.id,selected.sha256,selected.background?.sha256,selected.crop,selected.segmentFrame?.version])
  const [raw,setRaw]=useState<string|undefined>(initialOriginal?key:undefined)
  const [ink,setInk]=useState<{key:string;sha:string}|undefined>(initialOriginal?{key,sha:initialOriginal}:undefined)
  const variant=selected.originals?.find(v=>v.photo.sha256===(ink?.key===key?ink.sha:selected.originalPhoto?.sha256))
  const dimensions=album.measured.get(selected.sha256!)
  const mismatch=selected.segmentFrame&&dimensions&&selected.segmentFrame.size.some((n,i)=>n!==dimensions[i])
  const marked=variant?{...selected,originalPhoto:variant.photo}:selected
  const pair=!mismatch&&(!selected.crop||selected.size)&&!failed.has(marked.originalPhoto?.sha256??'') ? pairedOriginal(marked) : undefined
  const original=!!pair && raw===key
  const picture=original?pair:selected
  const image=original&&!selected.layer&&!selected.segmentFrame?picture:selected
  const versions=pair && <><Segmented<'digital'|'original'> size="small"
    aria-label={t('Topo version','Versão do croqui')} value={original?'original':'digital'}
    options={[{value:'digital',label:t('Digital topo','Croqui digital')},{value:'original',label:t('Original','Original')}]}
    onChange={value=>setRaw(value==='original'?key:undefined)} />
    {original&&variant&&selected.originals&&selected.originals.length>1&&<label className="rx-ink-select">
      {t('Printed line','Linha impressa')}
      <select value={variant.photo.sha256!} onChange={e=>setInk({key,sha:e.target.value})}>
        {selected.originals.map(v=><option key={v.photo.sha256} value={v.photo.sha256!}>{v.labels.join(', ')}</option>)}
      </select>
    </label>}</>
  const notes = climbNotes(item, rows.length ? rows : siblings.data?.items ?? [], child.data)
  const rock=image.rock && image.rock!==item.id && notes.get(image.rock)
  const change = (step: number) => { setFocused(undefined); setNatural(false); setRaw(undefined); setPosition((index + step + count) % count); setZoom(false) }
  const pager = !stack && count > 1 && <>
    <Button flat icon={<ChevronLeft />} onClick={() => change(-1)} aria-label={t('Previous image','Imagem anterior')} />
    <span aria-live="polite">{index + 1} / {count}</span>
    <Button flat icon={<ChevronRight />} onClick={() => change(1)} aria-label={t('Next image','Imagem seguinte')} />
  </>
  const measuring = image.inspect && !sheets.has(image.sha256!)
  const lineLabel=(id:string)=>image.layer?.find(l=>l.climbId===id)?.label
  const legend: Route[] | undefined = measuring ? undefined : image.layer&&!image.publication
    ? image.layer.map(l=>({climbId:l.climbId,color:'#dc00bd'}))
    : image.publication?.routes.filter(r=>
    !original||!variant||variant.climbIds.includes(r.climbId)).sort((a,b) =>
    image.reviewed ? 0 : image.layer ? lineLabel(a.climbId)!.localeCompare(lineLabel(b.climbId)!,undefined,{numeric:true}) : a.number-b.number)
  const active=focused??item.id
  const follow=(target:string,segment?:string)=>navigation?.choose({target,key:topoKey(selected),
    ...(segment?{segment}:{}),...(original&&picture.sha256?{original:picture.sha256}:{})})
  const printed=printedPhoto(image)
  const kind = climbPlate(image) ? t('Marked original · No digital overlay','Original marcado · Sem sobreposição digital') : image.artworkPurpose ? mapPurpose(image,t)??label(t,image.kind)
    : image.documentaryPhoto ? t('Documentary photo','Fotografia documental') : image.frame || image.beforeCleanup ? t('Guide reference','Referência do guia') : original ? originalLabel : image.id==='guide-plate:'+image.sha256 ? t('Marked illustration','Ilustração marcada') : printed ? t('Guide photo','Foto do guia') : label(t, image.kind)
  const references=guideKey(item,image,rows)
  const mapLinks=image.kind==='SOURCE_MAP' && <>
    <p className="rx-dim">{mapNotice(image,t)}</p>
    {references.length>0 && <nav className="rx-map-key" aria-label={t('Boulders on this map','Blocos neste mapa')}>
    {references.map(ref=><Button flat size="small" key={ref.id} title={ref.name} aria-label={ref.name}
      onClick={()=>{setLarge(false);if(!guide?.jump.current?.(ref.id))ctx.navigate('explore',{selected:ref.id,search:null,guideMap:item.id+'/'+image.sha256})}}>{ref.number}</Button>)}
  </nav>}
  </>
  const lighting=selected.layer||selected.segmentFrame?'':album.tone(picture)
  const adjustment=lighting && <Button flat size="small"
    onClick={()=>setNatural(value=>!value)}>
    {natural?t('Auto brightness','Brilho automático'):t('Original lighting','Luz original')}
  </Button>
  const photo = render(picture,kind+' · '+item.name,stack&&!large,Boolean(lighting)&&!natural,active,
    t('Loading topo…','A carregar o croqui…'))
  const bound=!measuring && !legend && !printed && !climbPlate(image) ? depicted(item,image) : []
  return <>
    {rock && <Button flat onClick={()=>ctx.navigate('explore',{selected:rock.id})}>{rock.name}</Button>}
    <figure className="rx-gallery">
    <button className="rx-original" type="button" aria-label={t('Open photo','Abrir foto')+' · '+item.name} onClick={()=>setLarge(true)}>{photo}</button>
    <figcaption>
      <div className="rx-caption">{!versions && <strong>{kind}</strong>}
        {image.source?.role==='WEB'? <span>{webCaption(image,t)}</span> : image.kind==='SOURCE_MAP' ? <span>{mapPagination(image,t)}</span> : image.pages ? <span>{t('Pages','Páginas')} {image.pages.join('–')}</span> : image.source && <span>{t('Page','Página')} {image.source.printedPage ?? image.source.page}</span>}
        {pager}{!large && versions}{!large && adjustment}
        <Button flat icon={<Expand />} aria-label={t('Enlarge','Ampliar')} onClick={() => setLarge(true)} />
      </div>
      {(picture.attribution||image.attribution) && <small>{mapAttribution(image,picture.attribution||image.attribution)}</small>}
      {!large && mapLinks}
      <FigureSelection.Provider value={{active,focus:setFocused,follow,
        title:large && image.kind!=='SOURCE_MAP' && !image.documentaryPhoto ? title : null}}>
      {bound.length>0 && <ol className="rx-group">{bound.map(id=><LegendRow key={id} ctx={ctx} item={item}
        image={image} route={{climbId:id,color:'currentColor'}} note={notes.get(id)} lookup={!siblings.loading && !siblings.failed}/>)}</ol>}
      {mismatch && <p role="status">{t('Photo dimensions changed. Only the original is available.',
        'As dimensões da foto mudaram. Só está disponível o original.')}</p>}
      {image.segmentFrame && !mismatch && <SegmentLegend ctx={ctx} frame={image.segmentFrame} active={active} title={title} focus={setFocused} follow={follow}/>}
      {printed && <PrintedLegend ctx={ctx} item={item} image={image} />}
      {legend && <ol className="rx-group">{legend.map(route =>
        <LegendRow key={route.climbId} ctx={ctx} item={item} image={image} route={route} highlighted={route.climbId===active}
          note={notes.get(route.climbId)} lookup={!siblings.loading && !siblings.failed} />
      )}</ol>}
      </FigureSelection.Provider>
    </figcaption>
    {large && ctx.page === 'explore' && <DialogPanel open unmountOnClose className="rx-media-dialog" width="100vw" title={
      <span className="rx-media-title" ref={setTitle} aria-live="polite" aria-atomic="true"><span>{kind}</span></span>} closable={false}
      onDismiss={() => setLarge(false)} actions={<>
        {pager}
        <Button flat icon={zoom ? <ZoomOut /> : <ZoomIn />} aria-label={zoom ? t('Fit','Ajustar') : t('Zoom','Ampliar')}
          onClick={() => setZoom(value => !value)} />
        <Button onClick={() => setLarge(false)}>{t('Close','Fechar')}</Button>
      </>}>
      {(versions||adjustment) && <div className="rx-caption">{versions}{adjustment}</div>}
      <div className="rx-lightbox" data-zoom={zoom} tabIndex={0}>{photo}</div>
      {mapLinks}
      {(picture.attribution||image.attribution) && <small>{picture.attribution||image.attribution}</small>}
    </DialogPanel>}
  </figure></>
}
