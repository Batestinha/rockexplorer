import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { GeoJSONSource, Map as LibreMap, MapLayerMouseEvent, MapLayerTouchEvent, MapMouseEvent, MapTouchEvent } from 'maplibre-gl'
import { Button } from '@topomare/ui'
import { Crosshair, Redo2, Trash2, Undo2 } from 'lucide-react'
import type { CanvasDrawing, CanvasGeometry, CanvasRequest, Context, MapCanvas } from '@rock/contract'
import {
  addVertex, areaSquareMetres, createHistory, insertVertex, isDirty, lengthMetres, midpoints, moveVertex, redo, removeVertex,
  replaceVertices, snap, toGeometry, undo, validate, verticesOf, type CanvasHistory, type DrawnGeometry, type Position
} from './canvas-geometry'

const SOURCE = 'rx-draw'
const HIT = 'rx-draw-hit'
const LAYERS = ['rx-draw-reference', 'rx-draw-fill', 'rx-draw-line', 'rx-draw-mid', 'rx-draw-vertex', HIT] as const
interface Session { request: CanvasRequest; history: CanvasHistory }
type Collection = GeoJSON.FeatureCollection<GeoJSON.Geometry, { role: string; index?: number; selected?: boolean }>

/** Everything the canvas draws, as one GeoJSON source: the shape, its vertex handles and the handles between them. */
export function canvasFeatures(session: Pick<Session, 'request'> & { vertices: readonly Position[] }, selected: number | null): Collection {
  const { shape, reference = [] } = session.request, vertices = session.vertices
  const features: Collection['features'] = reference.map(geometry => ({ type: 'Feature', properties: { role: 'ref' }, geometry: geometry as GeoJSON.Geometry }))
  if (shape === 'polygon' && vertices.length > 2) features.push({ type: 'Feature', properties: { role: 'fill' },
    geometry: { type: 'Polygon', coordinates: [[...vertices, vertices[0]!]] } })
  if (shape !== 'point' && vertices.length > 1) features.push({ type: 'Feature', properties: { role: 'line' },
    geometry: { type: 'LineString', coordinates: shape === 'polygon' && vertices.length > 2 ? [...vertices, vertices[0]!] : [...vertices] } })
  for (const mid of midpoints(shape, vertices)) features.push({ type: 'Feature', properties: { role: 'mid', index: mid.index },
    geometry: { type: 'Point', coordinates: mid.position } })
  vertices.forEach((vertex, index) => features.push({ type: 'Feature', properties: { role: 'vertex', index, selected: index === selected },
    geometry: { type: 'Point', coordinates: vertex } }))
  return { type: 'FeatureCollection', features }
}

/** A theme colour as the map can paint it: the browser resolves light-dark(), color-mix() and friends to plain sRGB. */
function themeColour(variable: string, fallback: string) {
  try {
    const probe = document.createElement('i')
    probe.style.color = `var(${variable}, ${fallback})`
    probe.hidden = true
    document.body.append(probe)
    const resolved = getComputedStyle(probe).color
    probe.remove()
    const context = document.createElement('canvas').getContext('2d')
    if (!context) return fallback
    context.fillStyle = fallback
    context.fillStyle = resolved
    const painted = String(context.fillStyle)
    return /^#[0-9a-f]{6}$/i.test(painted) ? painted : /^rgba?\(/.test(painted) ? painted : fallback
  } catch { return fallback }
}

function ensureLayers(map: LibreMap, coarse: boolean) {
  if (map.getSource(SOURCE)) return
  const accent = themeColour('--ui-accent', '#0a7d63')
  const role = (...names: string[]) => ['in', ['get', 'role'], ['literal', names]] as never
  map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({ id: 'rx-draw-reference', type: 'line', source: SOURCE, filter: role('ref'),
    paint: { 'line-color': '#5b6b73', 'line-width': 2, 'line-dasharray': [2, 2] } })
  map.addLayer({ id: 'rx-draw-fill', type: 'fill', source: SOURCE, filter: role('fill'), paint: { 'fill-color': accent, 'fill-opacity': 0.16 } })
  map.addLayer({ id: 'rx-draw-line', type: 'line', source: SOURCE, filter: role('line'), layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': accent, 'line-width': 3 } })
  map.addLayer({ id: 'rx-draw-mid', type: 'circle', source: SOURCE, filter: role('mid'),
    paint: { 'circle-radius': coarse ? 6 : 4.5, 'circle-color': '#ffffff', 'circle-stroke-color': accent, 'circle-stroke-width': 1.5, 'circle-opacity': 0.9 } })
  map.addLayer({ id: 'rx-draw-vertex', type: 'circle', source: SOURCE, filter: role('vertex'), paint: {
    'circle-radius': ['case', ['boolean', ['get', 'selected'], false], coarse ? 11 : 8.5, coarse ? 9 : 6.5],
    'circle-color': ['case', ['boolean', ['get', 'selected'], false], accent, '#ffffff'], 'circle-stroke-color': accent, 'circle-stroke-width': 2.5 } })
  // A finger needs a larger target than the handle that is drawn.
  map.addLayer({ id: HIT, type: 'circle', source: SOURCE, filter: role('vertex', 'mid'),
    paint: { 'circle-radius': coarse ? 22 : 12, 'circle-color': '#000000', 'circle-opacity': 0.01 } })
}
function removeLayers(map: LibreMap) {
  try {
    for (const id of [...LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  } catch { /* The style was replaced or the map removed; nothing is left to clean. */ }
}

function describe(drawing: CanvasDrawing, t: Context['t'], lang: Context['lang']) {
  const number = (value: number, digits = 0) => value.toLocaleString(lang, { maximumFractionDigits: digits })
  if (drawing.issues.includes('SELF_INTERSECTION')) return t('The outline crosses itself', 'O contorno cruza-se a si próprio')
  if (drawing.issues.includes('OUT_OF_RANGE')) return t('A point is outside the map', 'Há um ponto fora do mapa')
  if (drawing.shape === 'point') {
    const at = drawing.geometry?.type === 'Point' ? drawing.geometry.coordinates : null
    return at ? at[1].toFixed(6) + ', ' + at[0].toFixed(6) : t('Tap the map to place the point', 'Toque no mapa para colocar o ponto')
  }
  if (drawing.issues.includes('TOO_FEW_POINTS')) return drawing.points
    ? t('Add more points', 'Adicione mais pontos') : t('Tap the map to add points', 'Toque no mapa para adicionar pontos')
  const points = number(drawing.points) + ' ' + t('points', 'pontos')
  if (drawing.shape === 'line') return (drawing.lengthMetres >= 1000 ? number(drawing.lengthMetres / 1000, 2) + ' km' : number(drawing.lengthMetres) + ' m') + ' · ' + points
  const area = drawing.areaSquareMetres
  return (area >= 10_000 ? number(area / 10_000, 2) + ' ha' : number(area) + ' m²') + ' · ' + points
}

/**
 * The map canvas: one drawing at a time on the shared map. Returns the interface tools use, the controls to lay over the
 * map, and the click consumer the map calls before its own selection.
 */
export function useMapCanvas({ ctx, map, available, showMap }: { ctx: Context; map: LibreMap | undefined; available: boolean; showMap: () => void }) {
  const { t, lang } = ctx
  const [session, setSession] = useState<Session | null>(null)
  const [selected, select] = useState<number | null>(null)
  const coarse = useMemo(() => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches, [])
  const live = useRef<{ session: Session | null; selected: number | null }>({ session: null, selected: null })
  live.current = { session, selected }
  const drag = useRef<{ index: number; vertices: Position[]; moved: boolean; inserted: boolean } | undefined>(undefined)
  const quiet = useRef(0)

  const draw = useCallback((vertices?: readonly Position[], highlighted?: number | null) => {
    const current = live.current.session
    if (!map || !current) return
    try {
      ensureLayers(map, coarse)
      ;(map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(canvasFeatures(
        { request: current.request, vertices: vertices ?? current.history.vertices }, highlighted === undefined ? live.current.selected : highlighted))
    } catch { /* The style is between two states; the next styledata event redraws. */ }
  }, [map, coarse])
  const change = useCallback((next: (history: CanvasHistory) => CanvasHistory) =>
    setSession(current => current ? { ...current, history: next(current.history) } : current), [])
  const place = useCallback((position: Position, free = false): Position => {
    const lines = live.current.session?.request.snap
    if (!map || !lines?.length || free) return position
    return snap(position, lines as readonly Position[][], p => { const { x, y } = map.project(p); return [x, y] },
      pixel => { const { lng, lat } = map.unproject(pixel); return [lng, lat] }, coarse ? 18 : 10).position
  }, [map, coarse])

  // Layers live for the length of the session, and survive a basemap change.
  const active = !!session && !!map
  useEffect(() => {
    if (!map || !active) return
    const restyle = () => draw()
    map.on('styledata', restyle)
    return () => { map.off('styledata', restyle); removeLayers(map) }
  }, [map, active, draw])
  useEffect(() => { draw() }, [draw, session, selected])

  // Dragging a handle moves a vertex; dragging the handle between two vertices pulls a new one out of the segment.
  useEffect(() => {
    if (!map || !active) return
    const begin = (event: MapLayerMouseEvent | MapLayerTouchEvent) => {
      const current = live.current.session
      if (!current || ('points' in event && event.points.length !== 1)) return
      const hits = event.features ?? []
      const feature = hits.find(f => f.properties?.role === 'vertex') ?? hits[0]
      if (!feature) return
      event.preventDefault()
      const index = Number(feature.properties?.index), inserted = feature.properties?.role === 'mid'
      const vertices = inserted ? insertVertex(current.history, index, [event.lngLat.lng, event.lngLat.lat]).vertices : [...current.history.vertices]
      drag.current = { index, vertices, moved: false, inserted }
      if (inserted) draw(vertices, index)
    }
    const move = (event: MapMouseEvent | MapTouchEvent) => {
      const state = drag.current
      if (!state) return
      state.moved = true
      const free = 'altKey' in event.originalEvent && event.originalEvent.altKey
      state.vertices = state.vertices.map((vertex, i) => i === state.index ? place([event.lngLat.lng, event.lngLat.lat], free) : vertex)
      draw(state.vertices, state.index)
    }
    const end = () => {
      const state = drag.current
      if (!state) return
      drag.current = undefined
      quiet.current = Date.now() + 350
      if (state.moved || state.inserted) change(history => state.inserted
        ? insertVertex(history, state.index, state.vertices[state.index]!) : moveVertex(history, state.index, state.vertices[state.index]!))
      select(state.index)
    }
    map.on('mousedown', HIT, begin); map.on('touchstart', HIT, begin)
    map.on('mousemove', move); map.on('touchmove', move)
    map.on('mouseup', end); map.on('touchend', end); map.on('touchcancel', end)
    return () => {
      map.off('mousedown', HIT, begin); map.off('touchstart', HIT, begin)
      map.off('mousemove', move); map.off('touchmove', move)
      map.off('mouseup', end); map.off('touchend', end); map.off('touchcancel', end)
      drag.current = undefined
    }
  }, [map, active, draw, change, place])

  const removeSelected = useCallback(() => {
    const current = live.current
    if (!current.session) return
    const index = current.selected ?? current.session.history.vertices.length - 1
    change(history => removeVertex(history, index))
    select(null)
  }, [change])
  useEffect(() => {
    if (!active) return
    function key(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      if (event.defaultPrevented || target?.closest('input,textarea,select,[contenteditable=true]')) return
      const command = event.ctrlKey || event.metaKey
      if (command && event.key.toLowerCase() === 'z') { event.preventDefault(); change(event.shiftKey ? redo : undo); select(null) }
      else if (command && event.key.toLowerCase() === 'y') { event.preventDefault(); change(redo); select(null) }
      else if ((event.key === 'Delete' || event.key === 'Backspace') && live.current.selected !== null) { event.preventDefault(); removeSelected() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [active, change, removeSelected])

  /** A click the map hands over before selecting anything of its own. */
  const consume = useCallback((point: [number, number], detail: { point: { x: number; y: number } }) => {
    const current = live.current.session
    if (!current || !map) return false
    if (Date.now() < quiet.current) return true
    const hit = map.getLayer(HIT) ? map.queryRenderedFeatures([detail.point.x, detail.point.y], { layers: [HIT] })
      .find(f => f.properties?.role === 'vertex') : undefined
    if (hit && current.request.shape !== 'point') { select(Number(hit.properties?.index)); return true }
    change(history => addVertex(history, place(point)))
    select(null)
    return true
  }, [map, change, place])

  const drawing = useMemo<CanvasDrawing | null>(() => {
    if (!session) return null
    const { shape } = session.request, vertices = session.history.vertices
    return { id: session.request.id, shape, geometry: toGeometry(shape, vertices) as CanvasGeometry | null, points: vertices.length,
      lengthMetres: lengthMetres(shape, vertices), areaSquareMetres: shape === 'polygon' ? areaSquareMetres(vertices) : 0,
      issues: validate(shape, vertices), dirty: isDirty(session.history) }
  }, [session])

  const start = useCallback((request: CanvasRequest) => {
    select(null)
    setSession(current => current?.request.id === request.id ? { ...current, request }
      : { request, history: createHistory(request.shape, request.initial as DrawnGeometry | null | undefined) })
    // Bring an existing geometry into view once, without moving a camera that already shows it.
    const points = verticesOf(request.initial as DrawnGeometry | null | undefined)
    if (map && points.length && live.current.session?.request.id !== request.id) {
      const bounds = map.getBounds()
      if (!points.every(([lon, lat]) => bounds.contains([lon, lat]))) {
        const lons = points.map(p => p[0]), lats = points.map(p => p[1])
        map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 70, maxZoom: 17, duration: 300 })
      }
    }
  }, [map])
  const stop = useCallback((id: string) => { setSession(current => current?.request.id === id ? null : current); select(null) }, [])
  const replace = useCallback((geometry: CanvasGeometry | null) => { change(history => replaceVertices(history, geometry as DrawnGeometry | null)); select(null) }, [change])
  const canvas = useMemo<MapCanvas>(() => ({ available, showMap, drawing, start, stop, replace }), [available, showMap, drawing, start, stop, replace])

  const overlay: ReactNode = session && drawing && available ? <div className="rx-draw" data-shape={drawing.shape}>
    {coarse && drawing.shape !== 'point' && <span className="rx-draw-centre" aria-hidden="true"><Crosshair /></span>}
    <div className="rx-draw-bar" role="toolbar" aria-label={session.request.label}>
      <strong>{session.request.label}</strong>
      <span role="status" aria-live="polite">{describe(drawing, t, lang)}</span>
      <Button flat icon={<Undo2 />} aria-label={t('Undo', 'Anular')} aria-keyshortcuts="Control+z" disabled={!session.history.past.length}
        onClick={() => { change(undo); select(null) }} />
      <Button flat icon={<Redo2 />} aria-label={t('Redo', 'Refazer')} aria-keyshortcuts="Control+Shift+z" disabled={!session.history.future.length}
        onClick={() => { change(redo); select(null) }} />
      {drawing.shape !== 'point' && <Button flat icon={<Trash2 />} disabled={!drawing.points}
        aria-label={selected !== null ? t('Delete selected point', 'Eliminar ponto selecionado') : t('Delete last point', 'Eliminar último ponto')}
        onClick={removeSelected} />}
      {/* A finger hides what it points at: place a point under the crosshair instead. */}
      {coarse && map && <Button flat icon={<Crosshair />} aria-label={t('Add point at the centre', 'Adicionar ponto ao centro')}
        onClick={() => { const centre = map.getCenter(); change(history => addVertex(history, place([centre.lng, centre.lat]))); select(null) }} />}
    </div>
  </div> : null
  return { canvas, overlay, consume: session ? consume : undefined }
}
