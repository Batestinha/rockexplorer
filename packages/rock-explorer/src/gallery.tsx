import { useState } from 'react'
import { Button, DialogPanel } from '@topomare/ui'
import { ChevronLeft, ChevronRight, Expand, ImageOff, ZoomIn, ZoomOut } from 'lucide-react'
import type { Context } from '@rock/contract'
import { label, type Item, type Media } from './records'

export function photos(item: Item) {
  const order = new Map((item.details.mediaOrder ?? []).map((id, index) => [id, index]))
  return item.media.filter(m => m.status === 'READY' && m.sha256 && /^[a-f0-9]{64}$/i.test(m.sha256)
    && (m.kind !== 'TOPO' || Boolean(m.publication && m.publication.imageSha256 === m.sha256 &&
      m.publication.revisionId === m.revisionId)))
    .sort((a,b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) ||
      Number(b.kind === 'TOPO') - Number(a.kind === 'TOPO'))
}
export const mediaUrl = (image: Media) => '/api/v1/explorer/media/' + image.sha256

function Photo({ image, ctx, name }: { image: Media; ctx: Context; name: string }) {
  const { t } = ctx
  const [failed, setFailed] = useState(false)
  const kind = label(t, image.kind)
  if (failed) return <div className="rx-missing">
    <ImageOff aria-hidden />{t('Image unavailable','Imagem indisponível')}
    <Button onClick={() => setFailed(false)}>{t('Retry','Repetir')}</Button>
  </div>
  return <img src={mediaUrl(image)} alt={kind + ' · ' + name} onError={() => setFailed(true)} />
}

export function Gallery({ ctx, item }: { ctx: Context; item: Item }) {
  const { t, navigate } = ctx
  const media = photos(item)
  const [index, setIndex] = useState(0)
  const [large, setLarge] = useState(false)
  const [zoom, setZoom] = useState(false)
  const image = media[index] ?? media[0]
  if (!image) return null
  const change = (step: number) => { setIndex((index + step + media.length) % media.length); setZoom(false) }
  const pager = media.length > 1 && <>
    <Button flat icon={<ChevronLeft />} onClick={() => change(-1)} aria-label={t('Previous image','Imagem anterior')} />
    <span aria-live="polite">{index + 1} / {media.length}</span>
    <Button flat icon={<ChevronRight />} onClick={() => change(1)} aria-label={t('Next image','Imagem seguinte')} />
  </>
  const legend = image.publication?.routes.slice().sort((a,b) => a.number - b.number)
  const photo = <Photo key={image.id} image={image} name={item.name} ctx={ctx} />
  const kind = label(t, image.kind)
  return <figure className="rx-gallery">
    {photo}
    <figcaption>
      <div className="rx-caption"><strong>{kind}</strong>
        {image.source && <span>{t('Page','Página')} {image.source.printedPage ?? image.source.page}</span>}
        {pager}
        <Button flat icon={<Expand />} aria-label={t('Enlarge','Ampliar')} onClick={() => setLarge(true)} />
      </div>
      {image.attribution && <small>{image.attribution}</small>}
      {legend && <ol className="rx-group">{legend.map(route => {
        const part = image.presentation?.routes.find(value => value.problemId === route.climbId)
        return <li key={route.climbId}><button className="rx-row" type="button" aria-current={route.climbId === item.id || undefined}
          onClick={() => { if (item.id !== route.climbId) navigate('explore', { selected: route.climbId }) }}>
          <strong className="rx-num" style={{ borderColor: route.color }}>{part?.label || route.number}</strong>
          <span>{part?.name || t('Climb','Escalada')}</span>
          {part?.grade && <strong>{part.grade}</strong>}
        </button></li>
      })}</ol>}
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
