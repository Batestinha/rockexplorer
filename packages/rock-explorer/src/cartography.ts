import type { LayerSpecification, StyleSpecification } from 'maplibre-gl'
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
  outdoorContract?: string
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
export function available(manifest: Manifest) {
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
  return { sources, layers }
}

// Keep RockExplorer's original basemap, glyphs, label rules and marker artwork.
// Optional extra layers go below the runtime place and inspection layers.
export function extendMapStyle(base: StyleSpecification, tile: TileSet | undefined,
  overlays: TileSet[], relief: boolean, origin: string): StyleSpecification {
  if (!overlays.length && tile?.kind !== 'raster') return base
  const extra = overlayStyle(overlays, relief, origin,
    { line: '#45443f', paper: '#fff', trail: '#228450', route: '#b45712' })
  if (tile?.kind === 'raster') {
    extra.sources.customBase = { type: 'raster', tileSize: tile.tileSize, ...tileParams(tile, origin) }
    extra.layers.unshift({ id: 'customBase', type: 'raster', source: 'customBase' })
  }
  return { ...base, sources: { ...base.sources, ...extra.sources }, layers: [...base.layers, ...extra.layers] }
}

// A container can frame its branch even when it has no authored position.
// Never turn this camera field into a geometry, pin, route or direction.
export function browseFrame(item: Item) {
  if (!['REGION','AREA','SECTOR'].includes(item.kind) || item.view?.located === false ||
      item.lifecycle === 'ARCHIVED' || item.lifecycle === 'BUSTED') return
  const box = item.details?.openingBounds
  if (!Array.isArray(box) || box.length !== 2 || !box.every(p => Array.isArray(p) && p.length === 2 &&
      p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)) return
  if (box[0][0] <= box[1][0] && box[0][1] <= box[1][1]) return box
}

// Only draw the authorized projection. Never recover a missing vertex from
// a neighbouring segment, a spatial point, an approach or the raw record.
export function segmentLine(item: Item) {
  const line = item.geometry
  if (item.kind !== 'PATH_SEGMENT' || item.lifecycle === 'ARCHIVED' || item.lifecycle === 'BUSTED' ||
      line?.type !== 'LineString' || !Array.isArray(line.coordinates)) return
  const points = line.coordinates
  if (points.length < 2 || points.length > 65536 || !points.every(p =>
    Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
    Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)) return
  // Older packs calculated "located" from points and footprints only. A
  // conflicting flag needs the same owner record and exact line as proof.
  if (item.view?.located === false) {
    const record = item.view.record
    const saved = record?.line
    if (!record || record.id !== item.id || record.kind !== item.kind || !Number.isSafeInteger(record.revision) ||
        record.stage === 'ARCHIVED' || record.stage === 'BUSTED' ||
        record.revision !== item.revision || saved?.type !== 'LineString' ||
        !Array.isArray(saved.coordinates) || saved.coordinates.length !== points.length ||
        !points.every(([x,y],i) => {
          const p = saved.coordinates[i]
          return Array.isArray(p) && p.length === 2 && p[0] === x && p[1] === y
        })) return
  }
  return line
}

// Default browsing only exposes independent arrival evidence. An explicit
// search may also match a linked segment, without turning it into an arrival.
export function pathResults(params: URLSearchParams) {
  return params.get('kind') === 'PATH_SEGMENT' || !!params.get('q')?.trim()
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
    if (item.kind === 'PATH_SEGMENT') {
      const line = segmentLine(item)
      if (line) visit(line.coordinates)
      continue
    }
    const frame = browseFrame(item)
    if (frame) visit(frame)
    if (item.geometry) visit(item.geometry.coordinates)
    if (item.extent) visit(item.extent.coordinates)
  }
  return Number.isFinite(west) ? [west, south, east, north] as [number, number, number, number] : null
}
