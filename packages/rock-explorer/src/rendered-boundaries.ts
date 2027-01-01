import type { Map as LibreMap, MapGeoJSONFeature } from 'maplibre-gl'

// Keep the map, source data, feature state and style expressions inside Explorer.
// The observer sees only the presentation at one exposed viewport pixel.
type RecordShape = {
  id: string
  kind: string
  geometry?: { type: string } | null
  extent?: { type: string } | null
  view?: { record?: { spatial?: { footprint?: { type: string } | null } } }
}
const identifier = /^[a-zA-Z0-9_:.~-]{1,160}$/
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const classes = ['boundary', 'admin_level', 'maritime', 'disputed', 'protect_class', 'kind', 'kind_detail', 'class',
  'natural', 'waterway', 'highway', 'barrier', 'symbol', 'label_class', 'category', 'tourism', 'amenity']
const footprint = 'rockdev-selected-footprint'

function origin(source: string, layer: string) {
  if (source === footprint && layer.startsWith(footprint + '-')) return 'climbing-footprint'
  if (source === 'rockdev-places') return 'climbing-marker'
  if (source === 'rockdev-hit-highlight') return 'highlight'
  if (source === 'rx-selected-path') return 'selected-path'
  if (['rx-area-paths', 'rockdev-access-overlay', 'rockdev-access-passages'].includes(source)) return 'access'
  if (source.startsWith('rockdev-map-')) {
    const key = source.slice('rockdev-map-'.length)
    if (layer.startsWith('rockdev-outdoor:' + key + ':') || layer.startsWith('rockdev-base:' + key + ':')) return 'basemap'
    if (layer.startsWith('rockdev-overlay:' + key + ':')) return 'overlay'
  }
  if (source.startsWith('overlay-') || source === 'rockdev-thematic' || source === 'rockdev-raster-lneg-geological-sheets') return 'overlay'
}

function color(value: unknown) {
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return value
  // MapLibre returns evaluated, premultiplied sRGB components for data-driven paint.
  if (!value || typeof value !== 'object') return null
  const { r, g, b, a } = value as Record<'r'|'g'|'b'|'a', number>
  if (![r,g,b,a].every(Number.isFinite) || a <= 0 || a > 1) return null
  return '#' + [r,g,b].map(n => Math.round(255 * Math.max(0, Math.min(1, n / a))).toString(16).padStart(2, '0')).join('')
}

function describe(hit: MapGeoJSONFeature, selectedId: string | null) {
  const { layer, source, sourceLayer, properties } = hit
  const { id, type } = layer
  const role = origin(source, id)
  if (!role || !identifier.test(id) || !identifier.test(source) || (sourceLayer && !identifier.test(sourceLayer))) return
  const paint: Record<string, unknown> = layer.paint ?? {}
  const width = paint['line-width'], opacity = paint[type + '-opacity']
  // MapLibre 5 carries a cross-fade pair. Report the pattern for this zoom.
  const pattern = paint['line-dasharray']
  const dash = pattern && typeof pattern === 'object' && 'to' in pattern ? pattern.to : pattern
  const tags: Record<string, string | number> = {}
  if (role === 'basemap') for (const key of classes) {
    const value = properties[key]
    if (['string','number','boolean'].includes(typeof value) && /^[a-zA-Z0-9_-]{1,48}$/.test(String(value))) tags[key] = String(value)
  }
  if (role === 'overlay' && id.endsWith(':contours')) for (const key of ['elevation','interval']) {
    if (Number.isFinite(properties[key])) tags[key] = properties[key]
  }
  const placeId = role === 'climbing-footprint' ? properties.placeId :
    role === 'climbing-marker' && properties.nodeKind === 'PLACE' ? properties.id : undefined
  const owner = typeof placeId === 'string' && uuid.test(placeId) &&
    ['REGION','AREA','SECTOR','CLIFF','BOULDER','CLIMBING_FACILITY','SEARCH_AREA','PARKING'].includes(properties.kind)
    ? { id: placeId, kind: properties.kind, selected: placeId === selectedId,
        sketch: properties.sketch === true } : null
  return { role, layer: id, source, sourceLayer: sourceLayer ?? null, type, tags, owner,
    color: color(paint[type + '-color']), opacity: Number.isFinite(opacity) ? opacity : null,
    width: Number.isFinite(width) ? width : null,
    dash: Array.isArray(dash) && dash.length <= 12 && dash.every(Number.isFinite) ? dash : null }
}

function shape(value?: { type: string } | null) {
  if (!value) return null
  return ['Point','LineString','MultiLineString','Polygon','MultiPolygon'].includes(value.type) ? value.type : 'unknown'
}

// Unlike the SVG pins over native symbols, these buttons intercept the pixel.
// Never query behind them or read waiting places, labels or group membership.
function unlocated(target: HTMLButtonElement) {
  const { kind, unlocatedId, anchor, count, unlocatedAction } = target.dataset
  const box = target.getBoundingClientRect()
  return {
    role: 'unlocated', layer: 'rx-unknown-position',
    kind: kind && ['REGION','AREA','SECTOR','CLIFF','BOULDER','GROUP'].includes(kind) ? kind : null,
    id: kind !== 'GROUP' && unlocatedId && uuid.test(unlocatedId) ? unlocatedId : null,
    displayAnchor: anchor && uuid.test(anchor) ? anchor : null,
    count: kind === 'GROUP' ? (count && /^[1-9]\d{0,6}$/.test(count) ? Number(count) : null) : 1,
    action: unlocatedAction && ['select','chooser','zoom'].includes(unlocatedAction) ? unlocatedAction : null,
    named: !!target.getAttribute('aria-label')?.trim(), focusable: !target.disabled && target.tabIndex >= 0,
    box: [box.x,box.y,box.width,box.height].map(Math.round)
  }
}

function sample(map: LibreMap, x: number, y: number, selected: RecordShape | undefined) {
  const canvas = map.getCanvas()
  const exposed = (dx: number, dy: number) => document.elementFromPoint(x + dx + .5, y + dy + .5) === canvas
  const target = document.elementFromPoint(x + .5, y + .5)
  const button = target instanceof HTMLButtonElement && target.matches('.rx-unknown-position.maplibregl-marker') &&
    map.getCanvasContainer().contains(target) ? target : null
  if (target !== canvas && !button) return { error: 'obstructed' }
  if (map.isMoving()) return { error: 'unsettled' }
  const spatial = selected?.view?.record?.spatial
  const detail = selected && uuid.test(selected.id) && /^[A-Z_]{1,40}$/.test(selected.kind)
    ? { id: selected.id, kind: selected.kind, geometry: shape(selected.geometry), extent: shape(selected.extent),
        ...(spatial && 'footprint' in spatial ? { recordFootprint: shape(spatial.footprint) } : {}) }
    : null
  const frame = { pixel: [x,y], zoom: map.getZoom(), bearing: map.getBearing(),
    pitch: map.getPitch(), loaded: map.loaded(), detail }
  if (button) return { ...frame, button: unlocated(button), position: null, radius: 0, hits: [], omitted: 0, truncated: false }
  const box = canvas.getBoundingClientRect()
  const sx = canvas.clientWidth / box.width, sy = canvas.clientHeight / box.height
  const px = (x + .5 - box.left) * sx, py = (y + .5 - box.top) * sy
  const point = map.unproject([px,py])
  const hits: (NonNullable<ReturnType<typeof describe>> & { nearby: boolean })[] = []
  const seen = new Set<string>()
  let omitted = 0, truncated = false
  function collect(features: MapGeoJSONFeature[], nearby: boolean) {
    for (const hit of features) {
      if (!['line','fill','circle','symbol'].includes(hit.layer.type)) continue
      const feature = describe(hit, detail?.id ?? null)
      if (!feature) { omitted++; continue }
      const key = JSON.stringify(feature)
      if (seen.has(key)) continue
      if (hits.length >= 16) { truncated = true; break }
      seen.add(key)
      hits.push({ ...feature, nearby })
    }
  }
  collect(map.queryRenderedFeatures([px,py]), false)
  // A thin stroke can miss the pixel centre. Never expand across a control.
  const offsets = [-2,-1,0,1,2]
  const expanded = offsets.every(dx => offsets.every(dy => exposed(dx,dy)))
  if (expanded) collect(map.queryRenderedFeatures([[px-2*sx,py-2*sy],[px+2*sx,py+2*sy]]), true)
  return { ...frame, position: [point.lng,point.lat], radius: expanded ? 2 : 0, hits, omitted, truncated }
}

export function observeBoundaries(map: LibreMap, selected: RecordShape | undefined) {
  const canvas = map.getCanvas()
  const inspect = (event: Event) => {
    const request = (event as CustomEvent).detail
    if (!request || !Number.isInteger(request.x) || !Number.isInteger(request.y)) return
    try { request.result = sample(map, request.x, request.y, selected) }
    catch { request.result = { error: 'unavailable' } }
  }
  canvas.addEventListener('rockexplorer:boundaries', inspect)
  return () => canvas.removeEventListener('rockexplorer:boundaries', inspect)
}
