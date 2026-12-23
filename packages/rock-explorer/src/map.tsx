import { useEffect, useMemo, useRef, useState } from 'react'
import { AdwaitaStatusPage, Button, DialogPanel, LoadingIndicator } from '@topomare/ui'
import { Compass, Focus, Layers, List, MapPinOff, Minus, Plus, Search, X } from 'lucide-react'
import { Map as LibreMap, ScaleControl, type GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Context } from '@rock/contract'
import { label, marked, useRead, type Item, type PageData } from './records'
import { LayerDialog, type LayerSelection } from './layers'
import { overlayChoices, firstZoom, cameraScope, openingCamera, extent, styleFor, tileChoices, type Camera, type Manifest } from './cartography'

interface MapProps {
  ctx: Context
  query: string
  selected: Item | undefined
  active: boolean
  choose: (entry: Item) => void
  focus: number
}

function camera(map: LibreMap): Camera {
  return { center: map.getCenter().toArray(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }
}
function bounds(map: LibreMap) {
  const box = map.getBounds()
  const west = Math.max(-180, box.getWest()), east = Math.min(180, box.getEast())
  return [west, box.getSouth(), east, box.getNorth()].map(n => n.toFixed(7)).join(',')
}
function fit(map: LibreMap, items: Item[]) {
  const area = extent(items)
  if (area) map.fitBounds(area, { padding: Math.min(46, map.getContainer().clientHeight / 4), maxZoom: 16, duration: 0 })
}
const empty: Item[] = []

export default function ExplorerMap({ ctx, query, selected, active, choose, focus }: MapProps) {
  const { t, navigate } = ctx
  const manifest = useRead<Manifest>(ctx, '/v2/explorer/maps')
  const sources = useMemo(() => manifest.data ? tileChoices(manifest.data) : [], [manifest.data])
  const options = useMemo(() => manifest.data ? overlayChoices(manifest.data) : [], [manifest.data])
  const [layers, setLayers] = useState<LayerSelection>({ base: '', terrain: '', relief: false, overlays: [] })
  const tile = sources.find(s => s.id === layers.base) ?? sources[0]
  const overlays = useMemo(() => options.filter(s => s.kind === 'dem'
    ? s.id === layers.terrain : layers.overlays.includes(s.id)), [options, layers])
  const relief = layers.relief && overlays.some(s => s.kind === 'dem')
  const credits = [...new Set([tile, ...overlays].map(s => s?.attribution).filter(Boolean))].join(' · ')
  const [picker, setPicker] = useState(false)
  const [overlapIds, setOverlap] = useState<string[]>([])
  const container = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<LibreMap>()
  const scope = manifest.data ? cameraScope(ctx.access.user.id, manifest.data) : ''
  const [visibleArea, setVisibleArea] = useState<{ scope: string; box: string }>()
  const viewport = visibleArea?.scope === scope ? visibleArea.box : ''
  const [styleEpoch, setStyleEpoch] = useState(0)
  const [failed, setFailed] = useState(false)
  const [zoomLevel, setZoomLevel] = useState<number>()
  const [tileError, setTileError] = useState(false)
  const [moved, setMoved] = useState(false)
  const saved = useRef<{ scope: string; view: Camera; relief: boolean } | null>(null)
  const liveMap = useRef<LibreMap | null>(null)
  const appliedFocus = useRef(0)
  const fitted = useRef('')
  const initial = manifest.data?.geography?.initialCamera
  const search = new URLSearchParams(query)
  const global = Array.from(search.keys()).some(key => key !== 'sort')
  if (!global && viewport) search.set('bounds', viewport)
  search.set('limit', '600')
  const places = useRead<PageData>(ctx, active && tile && (viewport || global) && !failed ? '/v1/explorer/map?' + search : null)
  const items = places.data?.items ?? empty
  const overlap = items.filter(item => overlapIds.includes(item.id))
  const priorCamera = useRef<Camera | null>(null)
  useEffect(() => { setOverlap([]); setPicker(false) }, [active, query])

  useEffect(() => {
    const node = container.current
    if (!node || !tile || failed) return
    const last = saved.current?.scope === scope ? saved.current : undefined
    const previous = last?.view
    if (!previous) {
      priorCamera.current = null
      fitted.current = ''
      setMoved(false)
    }
    setTileError(false)
    let instance: LibreMap
    try {
      // A published terrain layer may have no coverage here (HTTP 204).
      // Wait for a decoded hillshade tile before allocating a 3D terrain mesh.
      const { terrain, ...style } = styleFor(node, tile, overlays, relief)
      instance = new LibreMap({
        container: node,
        style,
        ...openingCamera(initial, previous),
        renderWorldCopies: false,
        attributionControl: false, dragRotate: relief, pitchWithRotate: relief,
        pitch: relief ? (last?.relief ? previous?.pitch : 45) : 0, maxPitch: relief ? 65 : 0,
        ...(last?.relief && !relief ? { bearing: 0 } : {}),
        locale: { 'Map.Title': t('Map','Mapa') }
      })
      if (terrain) {
        const ready = instance.on('sourcedata', event => {
          if (event.source.type !== 'raster-dem' || !event.tile?.dem || event.tile.dem.dim < 2) return
          ready.unsubscribe()
          instance.setTerrain(terrain)
        })
      }
    } catch {
      setFailed(true)
      return
    }
    if (!relief) instance.touchZoomRotate.disableRotation()
    instance.addControl(new ScaleControl({ maxWidth: 88, unit: 'metric' }), 'bottom-left')
    liveMap.current = instance
    const resize = new ResizeObserver(() => {
      if (node.clientWidth && node.clientHeight) instance.resize()
    })
    resize.observe(node)
    const update = () => {
      setZoomLevel(instance.getZoom())
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (node.clientWidth && node.clientHeight) setVisibleArea({ scope, box: bounds(instance) })
      }, 240)
    }
    let timer: number
    instance.on('style.load', () => { setMap(instance); update() })
    instance.on('error', event => {
      if ('sourceId' in event && event.sourceId !== 'places-data') setTileError(true)
    })
    instance.on('moveend', event => { if (event.originalEvent) setMoved(true); update() })
    const watchdog = window.setTimeout(() => {
      if (!instance.getSource('places-data')) setFailed(true)
    }, 10000)
    const theme = new MutationObserver(() => setStyleEpoch(value => value + 1))
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      clearTimeout(watchdog)
      theme.disconnect()
      resize.disconnect()
      clearTimeout(timer)
      liveMap.current = null
      saved.current = { scope, view: camera(instance), relief }
      setMap(undefined)
      instance.remove()
    }
  }, [tile, initial, styleEpoch, failed, scope, overlays, relief, ctx.lang])
  useEffect(() => { if (active && map && map === liveMap.current) map.resize() }, [active, map])
  useEffect(() => {
    if (!map || !active || map !== liveMap.current) return
    if (focus !== appliedFocus.current && selected) {
      priorCamera.current ??= camera(map)
      appliedFocus.current = focus
      fit(map, [selected])
    } else if (!ctx.params.has('selected') && priorCamera.current) {
      map.jumpTo(priorCamera.current)
      priorCamera.current = null
    } else if (places.data && !ctx.params.has('selected') && fitted.current !== query) {
      fitted.current = query
      if (global && !ctx.params.has('bounds') && items.length) fit(map, items)
    }
  }, [map, active, focus, selected, places.data, query, items, global, ctx.params])

  useEffect(() => {
    if (!map || !active || map !== liveMap.current) return
    const entries = selected ? [...items.filter(item => item.id !== selected.id), selected] : items
    const data = map.getSource<GeoJSONSource>('places-data')
    data?.setData({
      type: 'FeatureCollection',
      features: entries.flatMap(item => [item.extent, item.geometry].flatMap(geometry =>
        geometry ? [{ type: 'Feature' as const, geometry, properties: {
          key: item.id, active: item.id === selected?.id,
          label: (item.name || label(t,item.kind)) + (marked(item, 'name') ? ' (?)' : '')
        } }] : []))
    })
    const select = (event: { point: { x: number; y: number } }) => {
      const { x, y } = event.point
      const hits = map.queryRenderedFeatures([[x-8,y-8],[x+8,y+8]], { layers: ['pins','pin-labels','paths','areas'] })
      const nearest = ['pins','pin-labels','paths','areas'].find(name => hits.some(hit => hit.layer.id === name))
      const keys = new Set(hits.filter(hit => hit.layer.id === nearest).map(hit => hit.properties.key))
      const found = entries.filter(entry => keys.has(entry.id))
      if (found.length === 1 && found[0]) choose(found[0])
      else if (found.length > 1) setOverlap(found.map(entry => entry.id))
    }
    map.on('click', select)
    return () => { map.off('click', select) }
  }, [map, items, selected, choose, t, active])

  const showList = () => navigate('explore', { view: 'list', selected: null })
  if (failed || manifest.failed || (manifest.data && !tile)) {
    return <AdwaitaStatusPage icon={<MapPinOff />} title={t('Map unavailable','Mapa indisponível')}
      action={<div className="rx-actions">
        <Button onClick={() => {
          setLayers({ base: '', terrain: '', relief: false, overlays: [] })
          setFailed(false)
          manifest.retry()
        }}>{t('Try again','Tentar novamente')}</Button>
        <Button variant="primary" icon={<List />} onClick={showList}>{t('Show list','Ver lista')}</Button>
      </div>} />
  }
  const zoom = (step: number) => { if (map) { map.zoomTo(map.getZoom() + step, { duration: 0 }); setMoved(true) } }
  const summary = places.data
  const minimum = tile ? Math.max(firstZoom(tile), ...overlays.map(firstZoom)) : 0
  const needZoom = zoomLevel !== undefined && zoomLevel < minimum
  const msg = places.failed ? t('Places unavailable','Locais indisponíveis')
    : tileError ? t('Some map tiles are unavailable','Parte do mapa está indisponível')
    : needZoom ? t('Zoom in to see all layers','Aproxime para ver todas as camadas')
    : summary && summary.total > items.length ? t('Only the first results are mapped','Só os primeiros resultados estão no mapa')
    : global && summary && !extent(items) ? t('No mapped results','Sem resultados no mapa') : null
  return <section className="rx-map" aria-label={t('Map','Mapa')}>
    <div ref={container} className="rx-canvas" />
    {manifest.loading && <LoadingIndicator label={t('Loading map…','A carregar o mapa…')} />}
    {map && <div className="rx-map-tools">
      <Button flat icon={<Plus />} aria-label={t('Zoom in','Aproximar')} onClick={() => zoom(1)} />
      <Button flat icon={<Minus />} aria-label={t('Zoom out','Afastar')} onClick={() => zoom(-1)} />
      <Button flat icon={<Focus />} aria-label={t('Fit results','Enquadrar resultados')}
        disabled={!extent(selected ? [selected] : items)} onClick={() => fit(map, selected ? [selected] : items)} />
      {(sources.length > 1 || options.length > 0) && <Button flat icon={<Layers />} aria-haspopup="dialog"
        aria-expanded={picker} aria-label={t('Map layers','Camadas')} title={t('Map layers','Camadas')}
        onClick={() => setPicker(true)} />}
      {relief && <Button flat icon={<Compass />} aria-label={t('Reset orientation','Repor orientação')}
        onClick={() => map.jumpTo({ pitch: 45, bearing: 0 })} />}
    </div>}
    {moved && map && <Button className="rx-area" pill icon={<Search />} onClick={() => {
      navigate('explore', { bounds: bounds(map), offset: null, selected: null })
      setMoved(false)
    }}>{t('Search here','Pesquisar aqui')}</Button>}
    {msg && <div role="status" className="rx-map-status">{msg}
      <Button flat onClick={() => {
        if (places.failed) places.retry()
        else if (tileError) { setTileError(false); setStyleEpoch(n => n + 1) }
        else if (needZoom && map) zoom(minimum - map.getZoom())
        else showList()
      }}>{places.failed || tileError ? t('Retry','Repetir') : needZoom ? t('Zoom in','Aproximar') : t('List','Lista')}</Button>
    </div>}
    {credits && <div className="rx-attribution">{credits}</div>}
    {active && picker && tile && <LayerDialog t={t} bases={sources} options={options}
      value={{ base: tile.id, terrain: overlays.find(s => s.kind === 'dem')?.id ?? '', relief,
        overlays: overlays.filter(s => s.kind !== 'dem').map(s => s.id) }}
      close={() => setPicker(false)} apply={next => {
        setPicker(false)
        if (next.base !== tile.id || next.terrain !== layers.terrain || next.relief !== relief ||
            next.overlays.length !== layers.overlays.length || next.overlays.some(id => !layers.overlays.includes(id))) {
          setLayers(next)
        }
      }} />}
    {active && !picker && overlap.length > 0 && <DialogPanel open unmountOnClose
      title={t('Choose a place','Escolher local')}
      closable={false} onDismiss={() => setOverlap([])}
      actions={<Button icon={<X />} onClick={() => setOverlap([])}>{t('Close','Fechar')}</Button>}>
      <div className="rx-stack">
        {overlap.map(entry => <Button key={entry.id} onClick={() => { setOverlap([]); choose(entry) }}>
            {entry.name}{marked(entry, 'name') ? ' (?)' : ''} · {label(t,entry.kind)}
          </Button>)}
      </div>
    </DialogPanel>}
  </section>
}
