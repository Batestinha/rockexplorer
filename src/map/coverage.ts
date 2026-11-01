type CoverageArea=GeoJSON.Polygon|GeoJSON.MultiPolygon;
type CoverageSource={coverage:CoverageArea};
export function mapSourceCoversPoint(
  source: CoverageSource,
  point: [number, number],
  _endpoint: "DEFAULT" | "ONLINE" | "OFFLINE" = "DEFAULT",
): boolean {
  // Composite imagery is rendered from its reviewed hosted archive in both
  // connected and offline-capable paths. The nested WMS coverage is retained
  // only as provenance/backward-compatible metadata.
  const coverage = source.coverage;
  return areaPolygons(coverage).some((polygon) =>
    pointInRing(point, polygon[0] ?? []) &&
    polygon.slice(1).every((hole) => !pointInRing(point, hole)));
}

export function mapSourceCoversViewport(
  source: CoverageSource,
  bounds: { west: number; south: number; east: number; north: number },
): boolean {
  if(bounds.west>bounds.east)return mapSourceCoversViewport(source,{...bounds,east:180})&&mapSourceCoversViewport(source,{...bounds,west:-180});
  if (!(bounds.west < bounds.east && bounds.south < bounds.north)) return false;
  const corners: [number, number][] = [
    [bounds.west, bounds.south],
    [bounds.west, bounds.north],
    [bounds.east, bounds.south],
    [bounds.east, bounds.north],
  ];
  if (!corners.every((corner) => mapSourceCoversPoint(source, corner))) return false;

  // Corners alone are insufficient for concave coverage and internal holes.
  // A coverage boundary entering the open viewport proves that some of the
  // rectangle may be unsupported. Treat shared/overlapping polygon boundaries
  // conservatively: a false negative selects BASE and cannot create a terrain wall.
  return areaPolygons(source.coverage).every((polygon) =>
    polygon.every((ring) => !ringBoundaryEntersViewport(ring, bounds)));
}

/** A flat hillshade can draw the covered part of a viewport. Displaced terrain
 * still requires mapSourceCoversViewport to avoid unsupported terrain edges. */
export function mapSourceIntersectsViewport(
  source: CoverageSource,
  bounds: { west: number; south: number; east: number; north: number },
): boolean {
  if(bounds.west>bounds.east)return mapSourceIntersectsViewport(source,{...bounds,east:180})||mapSourceIntersectsViewport(source,{...bounds,west:-180});
  if (!(bounds.west < bounds.east && bounds.south < bounds.north)) return false;
  const corners: [number, number][] = [[bounds.west,bounds.south],[bounds.west,bounds.north],
    [bounds.east,bounds.south],[bounds.east,bounds.north]];
  if (corners.some(point=>mapSourceCoversPoint(source,point))) return true;
  return areaPolygons(source.coverage).some(polygon=>{
    const ring=polygon[0]??[];
    return ring.some(([x,y])=>x>bounds.west&&x<bounds.east&&y>bounds.south&&y<bounds.north)||
      ringBoundaryEntersViewport(ring,bounds);
  });
}

export function mapAreaCoversPoint(
  area: CoverageArea,
  point: [number, number],
): boolean {
  return areaPolygons(area).some((polygon) =>
    pointInRing(point, polygon[0] ?? []) &&
    polygon.slice(1).every((hole) => !pointInRing(point, hole)));
}

type PolygonCoordinates = [number, number][][];

function areaPolygons(area: CoverageArea): PolygonCoordinates[] {
  return (area.type === "Polygon" ? [area.coordinates] : area.coordinates) as PolygonCoordinates[];
}

function pointInRing(point: [number, number], ring: [number, number][]): boolean {
  let inside = false;
  for (let current = 0, previous = ring.length - 1; current < ring.length; previous = current++) {
    const [currentX, currentY] = ring[current]!;
    const [previousX, previousY] = ring[previous]!;
    if (
      (currentY > point[1]) !== (previousY > point[1]) &&
      point[0] < (previousX - currentX) * (point[1] - currentY) /
        (previousY - currentY) + currentX
    ) inside = !inside;
  }
  return inside;
}

function ringBoundaryEntersViewport(
  ring: [number, number][],
  bounds: { west: number; south: number; east: number; north: number },
): boolean {
  for (let index = 1; index < ring.length; index += 1) {
    if (segmentEntersOpenViewport(ring[index - 1]!, ring[index]!, bounds)) return true;
  }
  return false;
}

function segmentEntersOpenViewport(
  from: [number, number],
  to: [number, number],
  bounds: { west: number; south: number; east: number; north: number },
): boolean {
  const inside = ([longitude, latitude]: [number, number]) =>
    longitude > bounds.west && longitude < bounds.east &&
    latitude > bounds.south && latitude < bounds.north;
  if (inside(from) || inside(to)) return true;
  const longitudeDelta = to[0] - from[0];
  const latitudeDelta = to[1] - from[1];
  const breaks = [0, 1];
  if (longitudeDelta !== 0) {
    breaks.push(
      (bounds.west - from[0]) / longitudeDelta,
      (bounds.east - from[0]) / longitudeDelta,
    );
  }
  if (latitudeDelta !== 0) {
    breaks.push(
      (bounds.south - from[1]) / latitudeDelta,
      (bounds.north - from[1]) / latitudeDelta,
    );
  }
  const ordered = [...new Set(breaks.filter((value) => value >= 0 && value <= 1))]
    .sort((left, right) => left - right);
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]!;
    const current = ordered[index]!;
    if (current <= previous) continue;
    const position = (previous + current) / 2;
    if (inside([
      from[0] + longitudeDelta * position,
      from[1] + latitudeDelta * position,
    ])) return true;
  }
  return false;
}
