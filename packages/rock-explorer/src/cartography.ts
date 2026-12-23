import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl'
import type { Item, Point } from './records'

export interface Camera { center: Point; zoom: number; bearing?: number }
interface TileSet {
  id: string
  title: string
  revision: string
  minzoom: number
  maxzoom: number
  kind: string
  role: string
  tileSize: number
  attribution: string
  vectorSchema?: string
}
export interface Manifest {
  sources: TileSet[]
  geography?: { id?: string; initialCamera: Camera }
  offlinePack?: string
}

// Pan and zoom survive a record refresh or tile layer change. A different
// pack, account or geographic profile has its own opening viewport.
export function cameraScope(userId: string, manifest: Manifest) {
  const opening = manifest.geography?.initialCamera
  return JSON.stringify([userId, manifest.offlinePack, manifest.geography?.id,
    opening?.center, opening?.zoom, opening?.bearing ?? 0])
}

export function openingCamera(initial: Camera | undefined, previous: Camera | undefined): Camera {
  const value = previous ?? initial
  if (!value || !Array.isArray(value.center) || value.center.length !== 2 ||
      !value.center.every(Number.isFinite) || Math.abs(value.center[0]) > 180 ||
      Math.abs(value.center[1]) > 90 || !Number.isFinite(value.zoom)) return { center:[0,0], zoom:1 }
  return { center: [...value.center], zoom: value.zoom, bearing: value.bearing ?? 0 }
}
export function tileChoices(manifest: Manifest) {
  return manifest.sources.filter(s => s.kind === 'vector' && s.role === 'VECTOR_BASEMAP' ||
    s.kind === 'raster' && /IMAGERY|ORTHO|BASEMAP/.test(s.role))
    .sort((a,b) => Number(b.vectorSchema === 'PROTOMAPS') - Number(a.vectorSchema === 'PROTOMAPS'))
}

// The provider only supplies tile bytes. Derive line work and fills from the active workspace palette.
export function styleFor(element: HTMLElement, tile: TileSet): StyleSpecification {
  const computed = getComputedStyle(element)
  const ink = (key: string) => {
    const probe = document.createElement('span')
    probe.style.color = computed.getPropertyValue('--ui-' + key)
    element.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }
  const land = ink('window-bg'), paper = ink('view-bg'), line = ink('dim-fg')
  const water = ink('info'), foliage = ink('success'), accent = ink('accent')
  const tiles = [location.origin + '/api/v1/explorer/tiles/' + encodeURIComponent(tile.id) + '/' +
    encodeURIComponent(tile.revision) + '/{z}/{x}/{y}']
  const params = { tiles, minzoom: tile.minzoom, maxzoom: Math.min(22, tile.maxzoom) }
  const raster = tile.kind === 'raster'
  const layers: LayerSpecification[] = [
    { id: 'paper', type: 'background', paint: { 'background-color': land } }
  ]
  if (raster) layers.push({ id: 'imagery', type: 'raster', source: 'base' })
  else {
    const fill = (name: string, color: string, opacity: number) => {
      layers.push({ id: name, source: 'base', 'source-layer': name, type: 'fill',
        paint: { 'fill-color': color, 'fill-opacity': opacity } })
    }
    const stroke = (name: string, color: string, opacity: number, width: number) => {
      layers.push({ id: name + width, source: 'base', 'source-layer': name, type: 'line',
        paint: { 'line-color': color, 'line-opacity': opacity, 'line-width':
          ['interpolate', ['linear'], ['zoom'], 5, width * .12, 14, width, 18, width * 2.2] } })
    }
    fill('earth', paper, .7)
    fill('landcover', foliage, .13)
    fill('landuse', foliage, .09)
    fill('water', water, .36)
    stroke('waterway', water, .5, 1)
    stroke('boundaries', line, .5, 1.5)
    stroke('roads', line, .48, 3.2)
    stroke('roads', paper, 1, 2.1)
    stroke('transportation', line, .36, 1.6)
    fill('buildings', line, .23)
    fill('building', line, .23)
    for (const name of ['places','place']) {
      layers.push({ id: name, source: 'base', 'source-layer': name, type: 'symbol',
        layout: { 'text-field': ['get','name'], 'text-font': ['sans-serif'], 'text-size': 12, 'text-padding': 8 },
        paint: { 'text-color': line, 'text-halo-color': paper, 'text-halo-width': 1.4 } })
    }
  }
  const selected: ExpressionSpecification = ['==', ['get', 'active'], true]
  layers.push(
    { id: 'areas', source: 'places-data', type: 'fill', filter: ['==', '$type', 'Polygon'],
      paint: { 'fill-color': accent, 'fill-opacity': ['case', selected, .24, .055] } },
    { id: 'paths', source: 'places-data', type: 'line', filter: ['!=', '$type', 'Point'],
      paint: { 'line-color': accent, 'line-width': ['case', selected, 4, 1.7],
        'line-opacity': ['case', selected, .95, .65], 'line-dasharray': [3,1.3] } },
    { id: 'pins', source: 'places-data', type: 'circle', filter: ['==', '$type', 'Point'],
      paint: { 'circle-color': ['case', selected, ink('accent-ink'), accent],
        'circle-radius': ['case', selected, 10, 6], 'circle-stroke-color': paper, 'circle-stroke-width': 2 } },
    { id: 'pin-labels', source: 'places-data', type: 'symbol', filter: ['==', '$type', 'Point'],
      layout: { 'text-field': ['get','label'], 'text-font': ['sans-serif'], 'text-size': 13, 'text-padding': 8,
        'text-anchor': 'top', 'text-offset': [0, .8], 'text-max-width': 13 },
      paint: { 'text-color': ink('window-fg'), 'text-halo-color': paper, 'text-halo-width': 2 } }
  )
  return { version: 8, sources: {
    base: raster ? { type: 'raster', tileSize: tile.tileSize, ...params } : { type: 'vector', ...params },
    'places-data': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }
  }, layers }
}

export function extent(items: Item[]) {
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity
  function visit(points: Point | Point[] | Point[][] | Point[][][]) {
    for (const point of points) {
      if (typeof point !== 'number') visit(point)
      else {
        const [x, y] = points as Point
        west = Math.min(west, x)
        east = Math.max(east, x)
        north = Math.max(north, y)
        south = Math.min(south, y)
        break
      }
    }
  }
  for (const item of items) {
    const shape = item.extent ?? item.geometry
    if (shape) visit(shape.coordinates)
  }
  return Number.isFinite(west) ? [west, south, east, north] as [number, number, number, number] : null
}
