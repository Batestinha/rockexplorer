import {ObjectIcon} from '@topomare/rockexplorer/ObjectIcon'
import { useState } from 'react'
import { Button, DialogPanel, Segmented } from '@topomare/ui'
import { ChevronLeft, ChevronRight, Expand, ImageOff, Pencil, ZoomIn, ZoomOut } from 'lucide-react'
import type { Context } from '@rock/contract'
import { depicted, sameView, type PhotoSample, type GuideActions } from './guide'
import { Mark } from './entries'
import { grade, isClimb, label, marked, useRead, type Entry, type Item, type PageData } from './records'

import { climbNotes, legendPath, type Note } from './legend'
import { guideKey, pairedOriginal, fullFrames, originalFallback, printedPhoto, printedMembers, printedNumber, guideAlbum, guidePlace, photos, photoPanels, splitPhoto, preferPanels, linkedSheet, coversNumbering, sameNumbering, type Slide, type Sheet } from './album'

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

function samplePhoto(img:HTMLImageElement):PhotoSample|undefined {
  const canvas=document.createElement('canvas')
  canvas.width=40;canvas.height=32
  const c=canvas.getContext('2d')
  if(!c||!img.naturalHeight)return
  try {
    c.imageSmoothingQuality='high'
    c.drawImage(img,0,0,40,32)
    const {data}=c.getImageData(0,0,40,32)
    const pixels=new Uint8ClampedArray(40*32)
    for(let i=0;i<pixels.length;i++)pixels[i]=(data[4*i]+2*data[4*i+1]+data[4*i+2])/4
    return {aspect:img.naturalWidth/img.naturalHeight,pixels}
  } catch {return}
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
    const extra=panels.filter(m=>!excluded.has(m.sha256!)&&!item.media.some(local=>local.sha256===m.sha256))
    const covered=new Set(extra.flatMap(m=>m.replaces??[]))
    available=[...extra,...available.filter(m=>!covered.has(m.sha256!))]
  }
  const views = preview ? fullFrames(item,available,failed) : available
  const slides = preferPanels(views.flatMap(m => {
    const sheet = m.inspect && sheets.get(m.sha256!)
    return sheet ? splitPhoto(item,m,sheet) : [m]
  })).map(m=>unloaded.has(m.sha256!) ? pairedOriginal(m) ?? m : m)
  // Compare a single marked panel and a single original only. Never transfer
  // problem bindings across photos or collapse an independently linked angle.
  const [samples,setSamples]=useState<Map<string,PhotoSample>>(()=>new Map())
  const candidates=item.kind==='BOULDER' && slides.length===2 && !slides.some(m=>m.barePhoto||m.frame||m.crop)
  const marked=candidates && slides.find(m=>printedPhoto(m) && printedMembers(item,m).length)
  const plain=marked && slides.find(m=>m.kind==='PHOTO' && m.imageView?.role==='ORIGINAL' &&
    !m.documentaryPhoto && !m.publication && !m.beforeCleanup &&
    depicted(item,m).every(id=>printedMembers(item,marked).includes(id)))
  const ink=marked && samples.get(marked.sha256!)
  const background=plain && samples.get(plain.sha256!)
  const media=marked && plain && ink && background && sameView(ink,background)
    ? [{...marked,barePhoto:plain}] : slides
  function render(image: Slide, alt: string, thumbnail=false) {
    const hash=image.sha256!, sheet=sheets.get(hash)
    const pending=image.inspect && !sheet
    const box=image.crop
    const raster=image.frame?.raster
    const img=<img key={raster ?? hash} src={raster && preview ? preview(raster) : '/api/v1/explorer/media/'+hash} alt={alt}
      loading={thumbnail?'lazy':'eager'} decoding="async"
      style={box?{position:'absolute',width:(100/box.width)+'%',height:(100/box.height)+'%',
        left:(-100*box.x/box.width)+'%',top:(-100*box.y/box.height)+'%',maxWidth:'none',maxHeight:'none'}
        :pending?{visibility:'hidden'}:undefined}
      onLoad={pending || (plain && !samples.has(hash)) ? event=>{
        if(pending){
          const measured=inspect(event.currentTarget,image)
          setSheets(current=>new Map(current).set(hash,measured))
        }
        if(plain && !samples.has(hash)){
          const sample=samplePhoto(event.currentTarget)
          if(sample)setSamples(current=>new Map(current).set(hash,sample))
        }
      }:undefined}
      onError={()=>{
        const original=image.originalPhoto?.sha256
        if(original && !raster)setUnloaded(current=>new Map(current).set(hash,original))
        else setFailed(current=>new Set(current).add(raster ?? hash))
      }} />
    if (!box || !sheet) return img
    const ratio=sheet.width*box.width/(sheet.height*box.height)
    return <span className="rx-frame" style={{aspectRatio:ratio,maxWidth:'min(100%,'+(60*ratio)+'dvh)'}}>{img}</span>
  }
  return {media,render,failed:new Set([...failed,...unloaded.keys()]),sheets,retry:()=>{setFailed(new Set());setUnloaded(new Map())}}
}

export function Cover({item,fallback}:{item:Item;fallback:React.ReactNode}) {
  const {media,render}=useAlbum(item)
  return media[0] ? render(media[0],'',true) : fallback
}

type Route = {climbId:string; number?:string|number; color:string}

function LegendRow({ctx, image, item, route, note, lookup}: {
  ctx: Context; image?: Slide; item: Item; route: Route; note?: Note | undefined; lookup: boolean
}) {
  const { t, navigate } = ctx
  const id = route.climbId
  // A large cliff can have more climbs than the first page. Only request
  // missing climbs in the visible panel, never every image on a guide sheet.
  const extra = useRead<Item>(ctx, lookup && !note ? '/v1/explorer/detail?' + new URLSearchParams({id}) : null)
  const record = note ?? (extra.data?.id === id ? extra.data : undefined)
  const part = image?.presentation?.routes.find(value => value.problemId === id)
  const name = record?.name || part?.name || t('Climb','Escalada')
  const number = image?.rock !== undefined ? route.number : part?.label || route.number
  const difficulty = part?.grade ?? (record && 'details' in record ? grade(record as Item) : (record as Entry|undefined)?.grade)
  const edit = ctx.development && ctx.access.development && ctx.access.actions.includes('rockdev.curate')
  const editLabel = t('Edit description','Editar descrição') + ' · ' + (number ? number+' · ' : '') + name
  const [expanded,expand]=useState(false)
  const inline=item.kind==='BOULDER' && (!record?.kind||record.kind==='PROBLEM') && ctx.renderProblem
  const entry=record && 'kind' in record ? record as Entry : undefined
  return <li className="rx-legend-row">
    <button className="rx-row" type="button" aria-current={id === item.id || undefined}
      aria-expanded={inline?expanded:undefined}
      onClick={event => {
        if(!inline){if(id!==item.id)navigate('explore',{selected:id});return}
        if(expanded && event.currentTarget.parentElement?.querySelector('[data-unsaved=true]') &&
           !window.confirm(t('Discard unsaved changes?', 'Descartar alterações por guardar?')))return
        expand(!expanded)
      }}>
      {number!=null && <strong className="rx-num" style={{borderColor:route.color}}>{number}</strong>}
      <span className="rx-entry">
        <span className="rx-legend-title"><ObjectIcon context="type" kind={record?.kind ?? 'CLIMB'}/><strong>{name}{entry&&marked(entry,'name')&&<Mark t={t}/>}</strong>{difficulty && <strong className="rx-grade">{difficulty}{entry&&marked(entry,'grade')&&<Mark t={t}/>}</strong>}</span>
        {record?.description && <span className="rx-description">{record.description}</span>}
      </span>
    </button>
    {edit && <Button flat icon={<Pencil />} title={editLabel} aria-label={editLabel}
      onClick={() => navigate('edit',{selected:id})} />}
    {expanded && inline && <div className="rx-inline">{inline(id,record?.description)}</div>}
  </li>
}

function PrintedProblem({ctx,item,image,rock,id}:{
  ctx:Context; item:Item; image:Slide; rock:string; id:string
}) {
  const other=useRead<Item>(ctx,id===item.id ? null : '/v1/explorer/detail?'+new URLSearchParams({id}),{acrossRefresh:true})
  const problem=id===item.id ? item : other.data
  const number=printedNumber(problem,rock,image,item)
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
  const ids=printedMembers(holder,image)
  return ids.length ? <ol className="rx-group">{ids.map(id=>
    <PrintedProblem key={id} ctx={ctx} item={item} image={image} rock={rock} id={id} />)}</ol> : null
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
  const originalLabel=t('Original topo','Croqui original')
  const [showPhotos,setShowPhotos] = useState(false)
  const [broken,setBroken] = useState<string>()
  const original = ctx.openOriginal && ctx.originalPreview ? originalFallback(item,media) : undefined
  const preview = original?.raster && original.raster !== broken && ctx.originalPreview?.(original.raster)
  const showingOriginal = !!preview && (!showPhotos || !media.length) && (!panels || !media.length)
  const [position,setPosition]=useState(0)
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
    const title = original.section ? t('Sector gallery','Galeria do setor')+' · '+original.section : originalLabel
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
    {tabs && <Segmented<'maps'|'photos'> size="small" aria-label={t('Guide images','Imagens do guia')}
      value={section} options={[
        {value:'maps',label:t('Maps','Mapas')+' ('+maps.length+')'},
        {value:'photos',label:t('Photos','Fotos')+' ('+frames.length+')'}
      ]} onChange={value=>{setSection(value);setPosition(0)}} />}
    {(failed.size>0 || broken) && <div className="rx-missing">
      <ImageOff aria-hidden/>{t('Image unavailable','Imagem indisponível')}
      <Button onClick={()=>{setBroken(undefined);retry()}}>{t('Retry','Repetir')}</Button>
    </div>}
    {(stack?media:media.slice(index,index+1)).map(current=>
      <Photo key={stack?JSON.stringify([current.id,current.sha256,current.crop]):section} {...{ctx,item,rows,guide,album,current,index,stack,setPosition,siblings,count:media.length}}/>)}
    {unmatched}
  </>
}

function Photo({ctx,item,rows,guide,album,current,index,stack,setPosition,siblings,count}:{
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
  const [raw,setRaw]=useState<string>()
  const selected = replacement && sheet
    ? splitPhoto(item,replacement,sheet).find(m=>sameNumbering(m,current)) ?? current
    : replacement ?? current
  const bare=!selected.crop && !failed.has(selected.barePhoto?.sha256??'') ? selected.barePhoto : undefined
  const pair=bare??(selected.crop?undefined:pairedOriginal(selected))
  const key=item.id+'/'+selected?.sha256
  const picture=pair && raw===key ? pair : selected
  const image:Slide=bare ? selected : picture
  const versions=bare ? <Button flat size="small" aria-pressed={raw!==key} onClick={()=>setRaw(raw===key?undefined:key)}>
    {raw===key?t('Show lines','Mostrar linhas'):t('Hide lines','Ocultar linhas')}
  </Button> : pair && <Segmented<'digital'|'original'> size="small"
    aria-label={t('Topo version','Versão do croqui')} value={raw===key?'original':'digital'}
    options={[{value:'digital',label:t('Digital topo','Croqui digital')},{value:'original',label:t('Original','Original')}]}
    onChange={value=>{setRaw(value==='original'?key:undefined);setZoom(false)}} />
  const notes = climbNotes(item, rows.length ? rows : siblings.data?.items ?? [], child.data)
  const rock=image.rock && image.rock!==item.id && notes.get(image.rock)
  const change = (step: number) => { setRaw(undefined); setPosition((index + step + count) % count); setZoom(false) }
  const pager = !stack && count > 1 && <>
    <Button flat icon={<ChevronLeft />} onClick={() => change(-1)} aria-label={t('Previous image','Imagem anterior')} />
    <span aria-live="polite">{index + 1} / {count}</span>
    <Button flat icon={<ChevronRight />} onClick={() => change(1)} aria-label={t('Next image','Imagem seguinte')} />
  </>
  const measuring = image.inspect && !sheets.has(image.sha256!)
  const legend = measuring ? undefined : image.publication?.routes.slice().sort((a,b) => a.number - b.number)
  const printed=printedPhoto(image)
  const kind = image.frame || image.beforeCleanup ? originalLabel : printed ? t('Guide photo','Foto do guia') : label(t, image.kind)
  const references=guideKey(item,image,rows)
  const mapLinks=image.kind==='SOURCE_MAP' && <>
    <p className="rx-dim">{t('Guide illustration. Paths shown here may be unverified.','Ilustração do guia. Os caminhos assinalados podem estar por verificar.')}</p>
    {references.length>0 && <nav className="rx-map-key" aria-label={t('Boulders on this map','Blocos neste mapa')}>
    {references.map(ref=><Button flat size="small" key={ref.id} title={ref.name} aria-label={ref.name}
      onClick={()=>{setLarge(false);if(!guide?.jump.current?.(ref.id))ctx.navigate('explore',{selected:ref.id,search:null,guideMap:item.id+'/'+image.sha256})}}>{ref.number}</Button>)}
  </nav>}
  </>
  const photo = render(picture,(bare && raw===key ? label(t,'PHOTO') : kind)+' · '+item.name,stack&&!large)
  const bound=!measuring && !legend && !printed ? depicted(item,image) : []
  return <>
    {rock && <Button flat onClick={()=>ctx.navigate('explore',{selected:rock.id})}>{rock.name}</Button>}
    {!large && !bare && versions}
    <figure className="rx-gallery">
    <button className="rx-original" type="button" aria-label={t('Open photo','Abrir foto')+' · '+item.name} onClick={()=>setLarge(true)}>{photo}</button>
    <figcaption>
      <div className="rx-caption"><strong>{kind}</strong>
        {image.pages ? <span>{t('Pages','Páginas')} {image.pages.join('–')}</span> : image.source && <span>{t('Page','Página')} {image.source.printedPage ?? image.source.page}</span>}
        {pager}{!large && bare && versions}
        <Button flat icon={<Expand />} aria-label={t('Enlarge','Ampliar')} onClick={() => setLarge(true)} />
      </div>
      {(picture.attribution||image.attribution) && <small>{picture.attribution||image.attribution}</small>}
      {!large && mapLinks}
      {bound.length>0 && <ol className="rx-group">{bound.map(id=><LegendRow key={id} ctx={ctx} item={item}
        image={image} route={{climbId:id,color:'currentColor'}} note={notes.get(id)} lookup={!siblings.loading && !siblings.failed}/>)}</ol>}
      {printed && <PrintedLegend ctx={ctx} item={item} image={image} />}
      {legend && <ol className="rx-group">{legend.map(route =>
        <LegendRow key={route.climbId} ctx={ctx} item={item} image={image} route={route}
          note={notes.get(route.climbId)} lookup={!siblings.loading && !siblings.failed} />
      )}</ol>}
    </figcaption>
    {large && ctx.page === 'explore' && <DialogPanel open unmountOnClose width="96vw" title={kind} closable={false}
      onDismiss={() => setLarge(false)} actions={<>
        {pager}
        <Button flat icon={zoom ? <ZoomOut /> : <ZoomIn />} aria-label={zoom ? t('Fit','Ajustar') : t('Zoom','Ampliar')}
          onClick={() => setZoom(value => !value)} />
        <Button onClick={() => setLarge(false)}>{t('Close','Fechar')}</Button>
      </>}>
      {versions}
      <div className="rx-lightbox" data-zoom={zoom} tabIndex={0}>{photo}</div>
      {mapLinks}
      {(picture.attribution||image.attribution) && <small>{picture.attribution||image.attribution}</small>}
    </DialogPanel>}
  </figure></>
}
