import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl'
import type { Item, Point } from './records'

export interface Camera { center: Point; zoom: number; bearing?: number; pitch?: number }
export interface TileSet {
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
  sourceLayer?: string
  encoding?: string
  terrainPurpose?: string
  labelSchema?: string
  labelMetadata?: { vector_layers: { id: string }[] }
  overlay?: { color: string; status: string }
  rights?: { viewAllowed?: boolean }
  offlineAllowed?: boolean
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
function available(manifest: Manifest) {
  return manifest.sources.filter(s => s.rights?.viewAllowed !== false &&
    (!manifest.offlinePack || s.offlineAllowed !== false))
}
export function tileChoices(manifest: Manifest) {
  return available(manifest).filter(s => s.kind === 'vector' && s.role === 'VECTOR_BASEMAP' ||
    s.kind === 'raster' && ['IMAGERY_BASEMAP','SATELLITE_BASEMAP','RASTER_BASEMAP'].includes(s.role))
    .sort((a,b) => Number(b.vectorSchema === 'PROTOMAPS') - Number(a.vectorSchema === 'PROTOMAPS'))
}
export function overlayChoices(manifest: Manifest) {
  return available(manifest).filter(s => {
    if (s.kind === 'dem') return s.role === 'LIDAR_DEM' && s.encoding === 'terrarium' &&
      (s.terrainPurpose === 'VISUALIZATION' || s.terrainPurpose === 'BOTH')
    if (s.kind === 'raster') return ['LIDAR_SLOPE','GEOLOGY_OVERLAY'].includes(s.role)
    if (s.kind !== 'vector' || !s.sourceLayer) return false
    if (s.role === 'THEMATIC_OVERLAY') return s.overlay?.status === 'READY' || s.overlay?.status === 'STALE'
    return ['TRAIL_OVERLAY','AUTHORITY_ROUTES','LIDAR_CONTOURS'].includes(s.role)
  })
}

// Vector tiles use MapLibre's 512px grid regardless of the archive's declared size.
export function firstZoom(tile: TileSet) {
  return Math.max(0, tile.minzoom - (tile.kind !== 'vector' && tile.tileSize === 256 ? 1 : 0))
}

function tileParams(tile: TileSet, origin: string) {
  const tiles = [origin + '/api/v1/explorer/tiles/' + encodeURIComponent(tile.id) + '/' +
    encodeURIComponent(tile.revision) + '/{z}/{x}/{y}']
  return { tiles, minzoom: tile.minzoom, maxzoom: Math.min(22, tile.maxzoom) }
}

function overlayStyle(overlays: TileSet[], relief: boolean, origin: string,
  colors: { line: string; paper: string; trail: string; route: string }) {
  const sources: StyleSpecification['sources'] = {}
  const layers: LayerSpecification[] = []
  const ordered = ['dem','raster','vector'].flatMap(kind => overlays.filter(s => s.kind === kind))
  for (const tile of ordered) {
    const source = 'overlay-' + tile.id
    const params = tileParams(tile, origin)
    if (tile.kind === 'dem') {
      const dem = { type: 'raster-dem', tileSize: tile.tileSize, encoding: 'terrarium', ...params } as const
      sources[source] = dem
      // Terrain and hillshade need independent DEM caches at different zoom levels.
      if (relief) sources.elevation = dem
      layers.push({ id: source, type: 'hillshade', source, paint: {
        'hillshade-exaggeration': .45, 'hillshade-shadow-color': colors.line, 'hillshade-highlight-color': colors.paper
      } })
    } else if (tile.kind === 'raster') {
      sources[source] = { type: 'raster', tileSize: tile.tileSize, ...params }
      layers.push({ id: source, type: 'raster', source, paint: { 'raster-opacity': .55 } })
    } else if (tile.sourceLayer) {
      sources[source] = { type: 'vector', ...params }
      const vector = { source, 'source-layer': tile.sourceLayer }
      const contour = tile.role === 'LIDAR_CONTOURS'
      const color = tile.overlay?.color ?? (contour ? colors.line :
        tile.role === 'TRAIL_OVERLAY' ? colors.trail : colors.route)
      if (tile.role === 'THEMATIC_OVERLAY') {
        layers.push({ ...vector, id: 'fill-' + source, type: 'fill', filter: ['==','$type','Polygon'],
          paint: { 'fill-color': color, 'fill-opacity': .23 } },
        { ...vector, id: 'dots-' + source, type: 'circle', filter: ['==','$type','Point'],
          paint: { 'circle-color': color, 'circle-radius': 4 } })
      }
      layers.push({ ...vector, id: source, type: 'line', filter: ['!=','$type','Point'],
        paint: { 'line-color': color, 'line-opacity': contour ? .52 : .9, 'line-width': contour ? 1 : 2,
          ...(tile.role === 'TRAIL_OVERLAY' ? { 'line-dasharray': [3,2] } : {}) } })
    }
  }
  return { sources, layers, ...(sources.elevation ? { terrain: { source: 'elevation', exaggeration: 1 } } : {}) }
}

// The provider only supplies tile bytes. Derive line work and fills from the active workspace palette.
export function styleFor(element: HTMLElement, tile: TileSet, overlays: TileSet[] = [], relief = false): StyleSpecification {
  // MapLibre cannot parse CSS Color 4 (including the workspace's OKLCH
  // tokens). Sample the palette together in the browser's default sRGB space.
  const keys = ['window-bg','view-bg','dim-fg','info','success','accent','warning','window-fg','accent-ink']
  const canvas = document.createElement('canvas')
  canvas.width = keys.length
  canvas.height = 1
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Map palette unavailable')
  const computed = getComputedStyle(element)
  keys.forEach((key, index) => {
    context.fillStyle = computed.getPropertyValue('--ui-' + key).trim()
    context.fillRect(index, 0, 1, 1)
  })
  const pixels = context.getImageData(0, 0, keys.length, 1).data
  const ink = (key: string) => {
    const i = keys.indexOf(key) * 4
    return `rgba(${pixels[i]},${pixels[i+1]},${pixels[i+2]},${pixels[i+3]/255})`
  }
  return mapStyle(tile, overlays, relief, location.origin, ink)
}

export function mapStyle(tile: TileSet, overlays: TileSet[], relief: boolean, origin: string,
  ink: (key: string) => string): StyleSpecification {
  const land = ink('window-bg'), paper = ink('view-bg'), line = ink('dim-fg')
  const water = ink('info'), foliage = ink('success'), accent = ink('accent')
  const params = tileParams(tile, origin)
  const { sources, layers: extras, terrain } = overlayStyle(overlays, relief, origin,
    { line, paper, trail: foliage, route: ink('warning') })
  const raster = tile.kind === 'raster'
  const layers: LayerSpecification[] = [
    { id: 'paper', type: 'background', paint: { 'background-color': land } }
  ]
  if (raster) layers.push({ id: 'imagery', type: 'raster', source: 'base' }, ...extras)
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
    const outdoor = tile.vectorSchema === 'ROCKDEV_OUTDOOR_V1'
    const open = tile.vectorSchema === 'OPENMAPTILES'
    if (!outdoor && !open) fill('earth', paper, .7)
    fill('landcover', foliage, .18)
    if (!outdoor) fill('landuse', foliage, .1)
    fill('water', water, .36)
    stroke(open ? 'waterway' : 'water', water, .5, 1)
    layers.push(...extras)
    stroke(open ? 'boundary' : 'boundaries', line, .5, 1.5)
    const roads = open ? 'transportation' : 'roads'
    stroke(roads, line, .54, 3.2)
    stroke(roads, paper, 1, 2.1)
    fill(open ? 'building' : 'buildings', line, .23)
    if (outdoor) {
      stroke('natural', line, .75, 1.6)
      stroke('infrastructure', line, .6, 1)
      stroke('barriers', line, .65, 1)
      stroke('trails', foliage, .9, 2)
    }
    const names = outdoor ? tile.labelSchema === 'topomare.rockdev.osm-labels.v1'
      ? (tile.labelMetadata?.vector_layers ?? []).map(l => l.id) : [] : [open ? 'place' : 'places']
    for (const name of names) {
      layers.push({ id: name, source: 'base', 'source-layer': name, type: 'symbol',
        ...(outdoor ? { filter: ['all',['>=',['zoom'],['get','display_min_zoom']],
          ['<=',['zoom'],['get','display_max_zoom']]] as ExpressionSpecification } : {}),
        layout: { 'text-field': ['get',outdoor ? 'label_text' : 'name'], 'text-font': ['sans-serif'],
          'symbol-placement': name === 'label_lines' ? 'line' : 'point',
          'symbol-sort-key': outdoor ? ['get','priority'] : 0, 'text-size': 12, 'text-padding': 8 },
        paint: { 'text-color': ink('window-fg'), 'text-halo-color': paper, 'text-halo-width': 1.4 } })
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
  return { version: 8, ...(terrain ? { terrain } : {}), sources: {
    ...sources,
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
