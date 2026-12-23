import { useState } from 'react'
import { Button, DialogPanel } from '@topomare/ui'
import { ChevronLeft, ChevronRight, Expand, ImageOff, Pencil, ZoomIn, ZoomOut } from 'lucide-react'
import type { Context } from '@rock/contract'
import { isClimb, label, useRead, type Item, type Media, type PageData } from './records'

import { climbNotes, legendPath, type Note } from './legend'
import { photos, photoPanels, splitPhoto, preferPanels, linkedSheet, sameClimbs, type Slide, type Sheet } from './album'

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
function useAlbum(item: Item) {
  const [sheets, setSheets] = useState<Map<string,Sheet>>(()=>new Map())
  const [failed, setFailed] = useState<Set<string>>(()=>new Set())
  const views = photos(item,failed)
  const media = preferPanels(views.flatMap(m => {
    const sheet = m.inspect && sheets.get(m.sha256!)
    return sheet ? splitPhoto(item,m,sheet) : [m]
  }))
  function render(image: Slide, alt: string, thumbnail=false) {
    const hash=image.sha256!, sheet=sheets.get(hash)
    const pending=image.inspect && !sheet
    const box=image.crop
    const img=<img key={hash} src={'/api/v1/explorer/media/'+hash} alt={alt}
      loading={thumbnail?'lazy':'eager'} decoding="async"
      style={box?{position:'absolute',width:(100/box.width)+'%',height:(100/box.height)+'%',
        left:(-100*box.x/box.width)+'%',top:(-100*box.y/box.height)+'%',maxWidth:'none',maxHeight:'none'}
        :pending?{visibility:'hidden'}:undefined}
      onLoad={pending?event=>{
        const measured=inspect(event.currentTarget,image)
        setSheets(current=>new Map(current).set(hash,measured))
      }:undefined}
      onError={()=>setFailed(current=>new Set(current).add(hash))} />
    if (!box || !sheet) return img
    const ratio=sheet.width*box.width/(sheet.height*box.height)
    return <span className="rx-frame" style={{aspectRatio:ratio,maxWidth:'min(100%,'+(60*ratio)+'dvh)'}}>{img}</span>
  }
  return {media,render,failed,sheets,retry:()=>setFailed(new Set())}
}

export function Cover({item,fallback}:{item:Item;fallback:React.ReactNode}) {
  const {media,render}=useAlbum(item)
  return media[0] ? render(media[0],'',true) : fallback
}

type Route = NonNullable<Media['publication']>['routes'][number]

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
  const number = part?.label || route.number
  const edit = ctx.development && ctx.access.development && ctx.access.actions.includes('rockdev.curate')
  const editLabel = t('Edit description','Editar descrição') + ' · ' + number + ' · ' + name
  return <li className="rx-legend-row">
    <button className="rx-row" type="button" aria-current={id === item.id || undefined}
      onClick={() => { if (id !== item.id) navigate('explore', { selected:id }) }}>
      <strong className="rx-num" style={{borderColor:route.color}}>{number}</strong>
      <span className="rx-entry">
        <span className="rx-legend-title"><strong>{name}</strong>{part?.grade && <strong className="rx-grade">{part.grade}</strong>}</span>
        {record?.description && <span className="rx-description">{record.description}</span>}
      </span>
    </button>
    {edit && <Button flat icon={<Pencil />} title={editLabel} aria-label={editLabel}
      onClick={() => navigate('edit',{selected:id})} />}
  </li>
}

export function Gallery({ ctx, item }: { ctx: Context; item: Item }) {
  const { t } = ctx
  const {media,render,failed,sheets,retry}=useAlbum(item)
  const [position,setPosition] = useState(0)
  const [large, setLarge] = useState(false)
  const [zoom, setZoom] = useState(false)
  const index = Math.min(position,media.length-1)
  const current = media[index]
  const link = linkedSheet(item,current)
  const child = useRead<Item>(ctx, link ? '/v1/explorer/detail?' + new URLSearchParams({id:link.id}) : null)
  const replacement = link && child.data?.id === link.id && child.data.parentId === item.id
    ? photos(child.data,failed).find(m=>m.cleaned && m.publication?.photoSha256 === link.sha256)
    : undefined
  const sheet = replacement && sheets.get(replacement.sha256!)
  const image = replacement && sheet
    ? splitPhoto(item,replacement,sheet).find(m=>sameClimbs(m,current)) ?? current
    : replacement ?? current
  const parent = isClimb(item.kind) ? item.parentId : item.id
  const hasSiblings = image?.publication?.routes.some(r => r.climbId !== item.id && r.climbId !== child.data?.id)
  const siblings = useRead<PageData>(ctx, parent && hasSiblings ? legendPath(parent) : null)
  const notes = climbNotes(item, siblings.data?.items ?? [], child.data)
  if (!image) return failed.size ? <div className="rx-missing">
    <ImageOff aria-hidden />{t('Image unavailable','Imagem indisponível')}
    <Button onClick={retry}>{t('Retry','Repetir')}</Button>
  </div> : null
  const change = (step: number) => { setPosition((index + step + media.length) % media.length); setZoom(false) }
  const pager = media.length > 1 && <>
    <Button flat icon={<ChevronLeft />} onClick={() => change(-1)} aria-label={t('Previous image','Imagem anterior')} />
    <span aria-live="polite">{index + 1} / {media.length}</span>
    <Button flat icon={<ChevronRight />} onClick={() => change(1)} aria-label={t('Next image','Imagem seguinte')} />
  </>
  const measuring = image.inspect && !sheets.has(image.sha256!)
  const legend = measuring ? undefined : image.publication?.routes.slice().sort((a,b) => a.number - b.number)
  const kind = label(t, image.kind)
  const photo = render(image,kind+' · '+item.name)
  return <figure className="rx-gallery">
    {photo}
    <figcaption>
      <div className="rx-caption"><strong>{kind}</strong>
        {image.source && <span>{t('Page','Página')} {image.source.printedPage ?? image.source.page}</span>}
        {pager}
        <Button flat icon={<Expand />} aria-label={t('Enlarge','Ampliar')} onClick={() => setLarge(true)} />
      </div>
      {image.attribution && <small>{image.attribution}</small>}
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
      <div className="rx-lightbox" data-zoom={zoom}>{photo}</div>
      {image.attribution && <small>{image.attribution}</small>}
    </DialogPanel>}
  </figure>
}
