import { useState } from 'react'
import { Button, DialogPanel, Segmented } from '@topomare/ui'
import { ChevronLeft, ChevronRight, Expand, ImageOff, Pencil, ZoomIn, ZoomOut } from 'lucide-react'
import type { Context } from '@rock/contract'
import { browsePath } from './visibility'
import { grade, isClimb, label, useRead, type Item, type Media, type PageData } from './records'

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

// Inspect only a requested image. Never download the rest of the gallery to
// decide what to show, or save additional copies outside the offline vault.
function useAlbum(item: Item, rows?: Item[], preview?: Context['originalPreview']) {
  const [sheets, setSheets] = useState<Map<string,Sheet>>(()=>new Map())
  const [failed, setFailed] = useState<Set<string>>(()=>new Set())
  // Keep the slot of a broken render. Removing it here would change the
  // ordering and can silently jump to the next viewpoint of the same climb.
  const [unloaded,setUnloaded]=useState<Map<string,string>>(()=>new Map())
  const excluded=new Set(failed)
  for(const [render,original] of unloaded) if(failed.has(original)) excluded.add(render)
  const available = rows ? guideAlbum(item,rows,excluded) : photos(item,excluded)
  const views = preview ? fullFrames(item,available,failed) : available
  const media = preferPanels(views.flatMap(m => {
    const sheet = m.inspect && sheets.get(m.sha256!)
    return sheet ? splitPhoto(item,m,sheet) : [m]
  })).map(m=>unloaded.has(m.sha256!) ? pairedOriginal(m) ?? m : m)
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
      onLoad={pending?event=>{
        const measured=inspect(event.currentTarget,image)
        setSheets(current=>new Map(current).set(hash,measured))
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

type Route = {climbId:string; number:string|number; color:string}

function LegendRow({ctx, image, item, route, note, lookup}: {
  ctx: Context; image: Slide; item: Item; route: Route; note?: Note | undefined; lookup: boolean
}) {
  const { t, navigate } = ctx
  const id = route.climbId
  // A large cliff can have more climbs than the first page. Only request
  // missing climbs in the visible panel, never every image on a guide sheet.
  const extra = useRead<Item>(ctx, lookup && !note ? '/v1/explorer/detail?' + new URLSearchParams({id}) : null)
  const record = note ?? (extra.data?.id === id ? extra.data : undefined)
  const part = image.presentation?.routes.find(value => value.problemId === id)
  const name = record?.name || part?.name || t('Climb','Escalada')
  const number = image.rock !== undefined ? route.number : part?.label || route.number
  const difficulty = part ? part.grade : record && 'details' in record ? grade(record as Item) : undefined
  const edit = ctx.development && ctx.access.development && ctx.access.actions.includes('rockdev.curate')
  const editLabel = t('Edit description','Editar descrição') + ' · ' + number + ' · ' + name
  return <li className="rx-legend-row">
    <button className="rx-row" type="button" aria-current={id === item.id || undefined}
      onClick={() => { if (id !== item.id) navigate('explore', { selected:id }) }}>
      <strong className="rx-num" style={{borderColor:route.color}}>{number}</strong>
      <span className="rx-entry">
        <span className="rx-legend-title"><strong>{name}</strong>{difficulty && <strong className="rx-grade">{difficulty}</strong>}</span>
        {record?.description && <span className="rx-description">{record.description}</span>}
      </span>
    </button>
    {edit && <Button flat icon={<Pencil />} title={editLabel} aria-label={editLabel}
      onClick={() => navigate('edit',{selected:id})} />}
  </li>
}

function PrintedProblem({ctx,item,image,rock,id}:{
  ctx:Context; item:Item; image:Slide; rock:string; id:string
}) {
  const other=useRead<Item>(ctx,id===item.id ? null : '/v1/explorer/detail?'+new URLSearchParams({id}))
  const problem=id===item.id ? item : other.data
  const number=printedNumber(problem,rock,image,item)
  if (other.failed) return <li><Button flat onClick={other.retry}>{ctx.t('Retry climb','Repetir escalada')}</Button></li>
  if (!number || problem?.id!==id) return null
  return <LegendRow ctx={ctx} item={item} image={image} note={problem} lookup={false}
    route={{climbId:id,number,color:'currentColor'}} />
}

function PrintedLegend({ctx,item,image}:{ctx:Context;item:Item;image:Slide}) {
  const rock=image.rock ?? (isClimb(item.kind) ? item.parentId : item.id)
  // Fetch a child rock only for slides inherited from its gallery.
  const owner=useRead<Item>(ctx,image.rock ? '/v1/explorer/detail?'+new URLSearchParams({id:image.rock}) : null)
  const holder=image.rock ? owner.data : item
  if (owner.failed) return <Button flat onClick={owner.retry}>{ctx.t('Retry photo','Repetir foto')}</Button>
  if (!rock || !holder || (image.rock && (holder.id!==rock || holder.parentId!==item.id))) return null
  const ids=printedMembers(holder,image)
  return ids.length ? <ol className="rx-group">{ids.map(id=>
    <PrintedProblem key={id} ctx={ctx} item={item} image={image} rock={rock} id={id} />)}</ol> : null
}

export function Gallery({ ctx, item }: { ctx: Context; item: Item }) {
  const { t } = ctx
  const guide=guidePlace(item)
  const contents=useRead<PageData>(ctx,item.kind==='SECTOR' && (item.hasChildren || item.view?.children.length)
    ? browsePath('items',new URLSearchParams({within:item.id,mode:'FLAT',limit:'5000'}),ctx.access) : null)
  const rows=contents.data?.items ?? []
  const {media:all,render,failed,sheets,retry}=useAlbum(item,guide ? rows : undefined,ctx.originalPreview)
  const [section,setSection]=useState<'maps'|'photos'>('maps')
  const maps=all.filter(m=>m.kind==='SOURCE_MAP')
  const frames=all.filter(m=>m.kind!=='SOURCE_MAP')
  const tabs=guide && maps.length>0 && frames.length>0
  const media=tabs ? (section==='maps' ? maps : frames) : all
  const [showPhotos,setShowPhotos] = useState(false)
  const [broken,setBroken] = useState<string>()
  const original = ctx.openOriginal && ctx.originalPreview ? originalFallback(item,all) : undefined
  const preview = original?.raster && original.raster !== broken && ctx.originalPreview?.(original.raster)
  const showingOriginal = !!preview && (!showPhotos || !media.length)
  const sourceMap=ctx.params.get('guideMap')
  const [position,setPosition] = useState(()=>Math.max(0,
    maps.findIndex(m=>m.sha256 && sourceMap===item.id+'/'+m.sha256)))
  const [large, setLarge] = useState(false)
  const [zoom, setZoom] = useState(false)
  const index = Math.min(position,media.length-1)
  const current = media[index]
  const link = showingOriginal ? undefined : linkedSheet(item,current)
  const child = useRead<Item>(ctx, link ? '/v1/explorer/detail?' + new URLSearchParams({id:link.id}) : null)
  const replacement = link && child.data?.id === link.id && child.data.parentId === item.id
    ? photos(child.data,failed).find(m=>m.cleaned && m.publication?.photoSha256 === link.sha256 && coversNumbering(current,m))
    : undefined
  const sheet = replacement && sheets.get(replacement.sha256!)
  const [raw,setRaw]=useState<string>()
  const selected = replacement && sheet
    ? splitPhoto(item,replacement,sheet).find(m=>sameNumbering(m,current)) ?? current
    : replacement ?? current
  const pair=pairedOriginal(selected)
  const key=item.id+'/'+selected?.sha256
  const image=pair && raw===key ? pair : selected
  const versions=pair && <Segmented<'digital'|'original'> size="small"
    aria-label={t('Topo version','Versão do croqui')} value={raw===key?'original':'digital'}
    options={[{value:'digital',label:t('Digital topo','Croqui digital')},{value:'original',label:t('Original','Original')}]}
    onChange={value=>{setRaw(value==='original'?key:undefined);setZoom(false)}} />
  const parent = isClimb(item.kind) ? item.parentId : item.id
  const hasSiblings = image?.publication?.routes.some(r => r.climbId !== item.id && r.climbId !== child.data?.id)
  const siblings = useRead<PageData>(ctx, !showingOriginal && !guide && parent && hasSiblings ? legendPath(parent) : null)
  const notes = climbNotes(item, guide ? rows : siblings.data?.items ?? [], child.data)
  const rock=image?.rock && notes.get(image.rock)
  const unavailable=contents.failed && <Button onClick={contents.retry}>{t('Retry sector photos','Repetir fotos do setor')}</Button>
  const originalLabel = t('Original topo','Croqui original')
  const toggle = preview && media.length > 0 && <Segmented<'original'|'photos'> size="small"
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
    </figure></>
  }
  if (!image) return failed.size || broken ? <div className="rx-missing">
    <ImageOff aria-hidden />{t('Image unavailable','Imagem indisponível')}
    <Button onClick={()=>{setBroken(undefined);retry()}}>{t('Retry','Repetir')}</Button>
  </div> : unavailable || null
  const change = (step: number) => { setRaw(undefined); setPosition((index + step + media.length) % media.length); setZoom(false) }
  const pager = media.length > 1 && <>
    <Button flat icon={<ChevronLeft />} onClick={() => change(-1)} aria-label={t('Previous image','Imagem anterior')} />
    <span aria-live="polite">{index + 1} / {media.length}</span>
    <Button flat icon={<ChevronRight />} onClick={() => change(1)} aria-label={t('Next image','Imagem seguinte')} />
  </>
  const measuring = image.inspect && !sheets.has(image.sha256!)
  const legend = measuring ? undefined : image.publication?.routes.slice().sort((a,b) => a.number - b.number)
  const printed=printedPhoto(image)
  const kind = image.frame || image.beforeCleanup ? originalLabel : printed ? t('Guide photo','Foto do guia') : label(t, image.kind)
  const references=guideKey(item,image,rows)
  const back=item.kind==='BOULDER' && item.parentId && sourceMap?.startsWith(item.parentId+'/')
    && /^[a-f0-9]{64}$/.test(sourceMap.slice(item.parentId.length+1))
  const mapLinks=references.length>0 && <nav className="rx-map-key" aria-label={t('Boulders on this map','Blocos neste mapa')}>
    {references.map(ref=><Button flat size="small" key={ref.id} title={ref.name} aria-label={ref.name}
      onClick={()=>{setLarge(false);ctx.navigate('explore',{selected:ref.id,search:null,guideMap:item.id+'/'+image.sha256})}}>{ref.number}</Button>)}
  </nav>
  const photo = render(image,kind+' · '+item.name)
  return <>
    {toggle}
    {tabs && <Segmented<'maps'|'photos'> size="small" aria-label={t('Guide images','Imagens do guia')}
      value={section} options={[
        {value:'maps',label:t('Maps','Mapas')+' ('+maps.length+')'},
        {value:'photos',label:t('Photos','Fotos')+' ('+frames.length+')'}
      ]} onChange={value=>{setRaw(undefined);setSection(value);setPosition(0);setZoom(false)}} />}
    {unavailable}
    {back && <Button flat onClick={()=>ctx.navigate('explore',{selected:item.parentId,search:null})}>
      {t('Back to guide map','Voltar ao mapa do guia')}</Button>}
    {rock && <Button flat onClick={()=>ctx.navigate('explore',{selected:rock.id})}>{rock.name}</Button>}
    {!large && versions}
    <figure className="rx-gallery">
    {photo}
    <figcaption>
      <div className="rx-caption"><strong>{kind}</strong>
        {image.pages ? <span>{t('Pages','Páginas')} {image.pages.join('–')}</span> : image.source && <span>{t('Page','Página')} {image.source.printedPage ?? image.source.page}</span>}
        {pager}
        <Button flat icon={<Expand />} aria-label={t('Enlarge','Ampliar')} onClick={() => setLarge(true)} />
      </div>
      {image.attribution && <small>{image.attribution}</small>}
      {!large && mapLinks}
      {printed && <PrintedLegend ctx={ctx} item={item} image={image} />}
      {legend && <ol className="rx-group">{legend.map(route =>
        <LegendRow key={route.climbId} ctx={ctx} item={item} image={image} route={route}
          note={notes.get(route.climbId)} lookup={!contents.loading && !siblings.loading && !siblings.failed} />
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
      {image.attribution && <small>{image.attribution}</small>}
    </DialogPanel>}
  </figure></>
}
