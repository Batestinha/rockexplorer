/**
 * The map canvas's drawing model: vertices of one point, line or polygon, with undo, redo, measurement, validation and
 * snapping. Pure functions; the MapLibre binding in canvas.tsx only turns pointer events into these operations.
 */
export type Position = [longitude: number, latitude: number]
export type CanvasShape = 'point' | 'line' | 'polygon'
export type DrawnGeometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'Polygon'; coordinates: Position[][] }
export type CanvasIssue = 'TOO_FEW_POINTS' | 'SELF_INTERSECTION' | 'TOO_MANY_POINTS' | 'OUT_OF_RANGE'

export interface CanvasHistory {
  shape: CanvasShape
  vertices: Position[]
  past: Position[][]
  future: Position[][]
  /** The vertices the session started from, to tell whether anything changed. */
  origin: string
}
export const MAX_VERTICES = 16_384
const HISTORY_LIMIT = 200
const EARTH_RADIUS = 6_371_008.8
const rad = (degrees: number) => degrees * Math.PI / 180
const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1]
const round = ([lon, lat]: Position): Position => [Math.round(lon * 1e7) / 1e7, Math.round(lat * 1e7) / 1e7]

/** The editable vertices of a geometry: a polygon's outer ring without its closing point. */
export function verticesOf(geometry: DrawnGeometry | null | undefined): Position[] {
  if (!geometry) return []
  if (geometry.type === 'Point') return [round(geometry.coordinates)]
  if (geometry.type === 'LineString') return geometry.coordinates.map(round)
  const ring = geometry.coordinates[0] ?? []
  const open = ring.length > 1 && same(ring[0]!, ring.at(-1)!) ? ring.slice(0, -1) : ring
  return open.map(round)
}

export function createHistory(shape: CanvasShape, initial?: DrawnGeometry | null): CanvasHistory {
  const vertices = verticesOf(initial)
  return { shape, vertices, past: [], future: [], origin: JSON.stringify(vertices) }
}
export const isDirty = (history: CanvasHistory) => JSON.stringify(history.vertices) !== history.origin

function commit(history: CanvasHistory, vertices: Position[]): CanvasHistory {
  if (JSON.stringify(vertices) === JSON.stringify(history.vertices)) return history
  return { ...history, vertices, past: [...history.past.slice(-HISTORY_LIMIT + 1), history.vertices], future: [] }
}
export function undo(history: CanvasHistory): CanvasHistory {
  const previous = history.past.at(-1)
  return previous ? { ...history, vertices: previous, past: history.past.slice(0, -1), future: [history.vertices, ...history.future] } : history
}
export function redo(history: CanvasHistory): CanvasHistory {
  const [next, ...future] = history.future
  return next ? { ...history, vertices: next, past: [...history.past, history.vertices], future } : history
}

/** A click on the map: a point is replaced, a line or polygon grows by one vertex. */
export function addVertex(history: CanvasHistory, position: Position): CanvasHistory {
  const point = round(position)
  if (history.shape === 'point') return commit(history, [point])
  if (history.vertices.length >= MAX_VERTICES || (history.vertices.length && same(history.vertices.at(-1)!, point))) return history
  return commit(history, [...history.vertices, point])
}
/** Insert before `index`; used by the handle in the middle of a segment. */
export function insertVertex(history: CanvasHistory, index: number, position: Position): CanvasHistory {
  if (history.shape === 'point' || history.vertices.length >= MAX_VERTICES) return history
  const at = Math.max(0, Math.min(history.vertices.length, index))
  return commit(history, [...history.vertices.slice(0, at), round(position), ...history.vertices.slice(at)])
}
export function moveVertex(history: CanvasHistory, index: number, position: Position): CanvasHistory {
  if (!history.vertices[index]) return history
  return commit(history, history.vertices.map((vertex, i) => i === index ? round(position) : vertex))
}
export function removeVertex(history: CanvasHistory, index: number): CanvasHistory {
  if (!history.vertices[index]) return history
  return commit(history, history.vertices.filter((_, i) => i !== index))
}
export function replaceVertices(history: CanvasHistory, geometry: DrawnGeometry | null): CanvasHistory {
  return commit(history, verticesOf(geometry))
}

/** Where a new vertex can be pulled out of a segment. `index` is the position the new vertex would take. */
export function midpoints(shape: CanvasShape, vertices: readonly Position[]): { index: number; position: Position }[] {
  if (shape === 'point' || vertices.length < 2) return []
  const result: { index: number; position: Position }[] = []
  const last = shape === 'polygon' && vertices.length > 2 ? vertices.length : vertices.length - 1
  for (let i = 0; i < last; i++) {
    const a = vertices[i]!, b = vertices[(i + 1) % vertices.length]!
    result.push({ index: i + 1, position: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] })
  }
  return result
}

export function distanceMetres(a: Position, b: Position) {
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)))
}
export function lengthMetres(shape: CanvasShape, vertices: readonly Position[]) {
  let total = 0
  for (let i = 1; i < vertices.length; i++) total += distanceMetres(vertices[i - 1]!, vertices[i]!)
  if (shape === 'polygon' && vertices.length > 2) total += distanceMetres(vertices.at(-1)!, vertices[0]!)
  return total
}
/** Spherical polygon area (Chamberlain–Duquette), good to well under a percent at the sizes drawn here. */
export function areaSquareMetres(vertices: readonly Position[]) {
  if (vertices.length < 3) return 0
  let total = 0
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i]!, b = vertices[(i + 1) % vertices.length]!
    total += rad(b[0] - a[0]) * (2 + Math.sin(rad(a[1])) + Math.sin(rad(b[1])))
  }
  return Math.abs(total * EARTH_RADIUS * EARTH_RADIUS / 2)
}

function crosses(a: Position, b: Position, c: Position, d: Position) {
  const side = (p: Position, q: Position, r: Position) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  const d1 = side(c, d, a), d2 = side(c, d, b), d3 = side(a, b, c), d4 = side(a, b, d)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}
/** A polygon ring that crosses itself has no defined inside; paths may cross themselves. */
export function selfIntersects(vertices: readonly Position[]) {
  const n = vertices.length
  if (n < 4) return false
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (j === i + 1 || (i === 0 && j === n - 1)) continue
    if (crosses(vertices[i]!, vertices[(i + 1) % n]!, vertices[j]!, vertices[(j + 1) % n]!)) return true
  }
  return false
}
export function validate(shape: CanvasShape, vertices: readonly Position[]): CanvasIssue[] {
  const issues: CanvasIssue[] = []
  const minimum = shape === 'point' ? 1 : shape === 'line' ? 2 : 3
  if (vertices.length < minimum) issues.push('TOO_FEW_POINTS')
  if (vertices.length > MAX_VERTICES) issues.push('TOO_MANY_POINTS')
  if (vertices.some(([lon, lat]) => !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 85)) issues.push('OUT_OF_RANGE')
  if (shape === 'polygon' && vertices.length <= 2_000 && selfIntersects(vertices)) issues.push('SELF_INTERSECTION')
  return issues
}

/** GeoJSON for saving: a closed, counter-clockwise outer ring for a polygon. Null until the shape is complete and valid. */
export function toGeometry(shape: CanvasShape, vertices: readonly Position[]): DrawnGeometry | null {
  if (validate(shape, vertices).length) return null
  if (shape === 'point') return { type: 'Point', coordinates: vertices[0]! }
  if (shape === 'line') return { type: 'LineString', coordinates: [...vertices] }
  let signed = 0
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i]!, b = vertices[(i + 1) % vertices.length]!
    signed += (b[0] - a[0]) * (b[1] + a[1])
  }
  const ring = signed > 0 ? [...vertices].reverse() : [...vertices]
  return { type: 'Polygon', coordinates: [[...ring, ring[0]!]] }
}

/** A circle as a polygon, for a search area given by its centre and radius. */
export function circlePolygon(centre: Position, radiusMetres: number, steps = 48): DrawnGeometry {
  const ring: Position[] = []
  const lat = rad(centre[1]), angular = radiusMetres / EARTH_RADIUS
  for (let i = 0; i < steps; i++) {
    const bearing = 2 * Math.PI * i / steps
    const y = Math.asin(Math.sin(lat) * Math.cos(angular) + Math.cos(lat) * Math.sin(angular) * Math.cos(bearing))
    const x = rad(centre[0]) + Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(lat), Math.cos(angular) - Math.sin(lat) * Math.sin(y))
    ring.push(round([x * 180 / Math.PI, y * 180 / Math.PI]))
  }
  return { type: 'Polygon', coordinates: [[...ring, ring[0]!]] }
}

/**
 * Snap a pointer position to the nearest vertex, or else the nearest point on a segment, of the candidate lines, when it
 * is within `tolerance` pixels. Vertices win over segments so that shared corners coincide exactly.
 */
export function snap(position: Position, candidates: readonly (readonly Position[])[], project: (p: Position) => [number, number],
  unproject: (pixel: [number, number]) => Position, tolerance: number): { position: Position; snapped: boolean } {
  const target = project(position)
  let best: { distance: number; position: Position } | undefined
  for (const line of candidates) for (const vertex of line) {
    const [x, y] = project(vertex), distance = Math.hypot(x - target[0], y - target[1])
    if (distance <= tolerance && (!best || distance < best.distance)) best = { distance, position: vertex }
  }
  if (best) return { position: round(best.position), snapped: true }
  for (const line of candidates) for (let i = 1; i < line.length; i++) {
    const a = project(line[i - 1]!), b = project(line[i]!)
    const dx = b[0] - a[0], dy = b[1] - a[1], span = dx * dx + dy * dy
    if (!span) continue
    const k = Math.max(0, Math.min(1, ((target[0] - a[0]) * dx + (target[1] - a[1]) * dy) / span))
    const foot: [number, number] = [a[0] + k * dx, a[1] + k * dy], distance = Math.hypot(foot[0] - target[0], foot[1] - target[1])
    if (distance <= tolerance && (!best || distance < best.distance)) best = { distance, position: unproject(foot) }
  }
  return best ? { position: round(best.position), snapped: true } : { position: round(position), snapped: false }
}

/** The part of a recorded or imported track between two of its points, as a path to edit. */
export function trackSegment(track: readonly Position[], from: number, to: number): Position[] {
  const start = Math.max(0, Math.min(from, to)), end = Math.min(track.length - 1, Math.max(from, to))
  const out: Position[] = []
  for (let i = start; i <= end; i++) {
    const point = round(track[i]!)
    if (!out.length || !same(out.at(-1)!, point)) out.push(point)
  }
  return out
}

/** Douglas–Peucker in metres, so a GPS track becomes a path with handles a person can edit. */
export function simplify(line: readonly Position[], toleranceMetres: number): Position[] {
  if (line.length < 3 || toleranceMetres <= 0) return [...line]
  const scale = Math.cos(rad(line[0]![1]))
  const xy = line.map(([lon, lat]) => [rad(lon) * scale * EARTH_RADIUS, rad(lat) * EARTH_RADIUS] as const)
  const keep = new Uint8Array(line.length); keep[0] = 1; keep[line.length - 1] = 1
  const stack: [number, number][] = [[0, line.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const [ax, ay] = xy[a]!, [bx, by] = xy[b]!, dx = bx - ax, dy = by - ay, span = dx * dx + dy * dy
    let worst = -1, far = 0
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i]!
      const k = span ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / span)) : 0
      const distance = Math.hypot(px - (ax + k * dx), py - (ay + k * dy))
      if (distance > far) { far = distance; worst = i }
    }
    if (worst > 0 && far > toleranceMetres) { keep[worst] = 1; stack.push([a, worst], [worst, b]) }
  }
  return line.filter((_, i) => keep[i]).map(p => round(p as Position))
}
