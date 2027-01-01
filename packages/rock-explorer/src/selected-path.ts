import { segmentLine } from './cartography'
import { useEffect } from 'react'
import { Marker, type Map as LibreMap } from 'maplibre-gl'
import type { Item } from './records'
import { hitsPin } from '@topomare/rockexplorer/map/marker-layout'
import { GYM_GROUP_MARKER_LAYER } from '@topomare/rockexplorer/map/gym-group-interaction'

const source = 'rx-selected-path'
const halo = source + '-halo', stroke = source + '-line'
const ink = '#c21863'

// A segment is selectable even when no approach uses it. Keep it independent
// of routing, access overlays and other segments, including any across a gap.
export function useSelectedPath(map: LibreMap | undefined, item: Item | undefined) {
  const line = item && segmentLine(item)
  useEffect(() => {
    if (!map || !line) return
    const points = [line.coordinates[0]!, line.coordinates.at(-1)!]
    // Parking pins live above the canvas. A ring at the very same point
    // must remain visible without stealing the pin's click or moving it.
    const rings = points.map(point => {
      const element = document.createElement('span')
      element.className = 'rx-path-end'
      element.setAttribute('aria-hidden', 'true')
      Object.assign(element.style, {
        pointerEvents: 'none', zIndex: '1', boxSizing: 'border-box', width: '16px', height: '16px',
        borderRadius: '50%', border: '3px solid ' + ink, backgroundColor: '#ffffff'
      })
      return new Marker({ element, anchor: 'center', subpixelPositioning: true }).setLngLat(point).addTo(map)
    })
    const paint = () => {
      if (!map.style || map.getLayer(stroke) || !map.getStyle()) return
      if (!map.getSource(source)) map.addSource(source, {
        type: 'geojson', tolerance: 0,
        data: { type: 'Feature', properties: {}, geometry: line }
      })
      for (const [id, color, width] of [[halo, '#ffffff', 9], [stroke, ink, 5]] as const) {
        if (!map.getLayer(id)) map.addLayer({
          id, source, type: 'line', filter: ['==', '$type', 'LineString'],
          layout: { 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width }
        })
      }
    }
    // A replacement style can drop custom layers. Idle also covers a style
    // diff. Install without waiting for unrelated base tiles.
    map.on('style.load', paint)
    map.on('idle', paint)
    paint()
    return () => {
      map.off('style.load', paint)
      map.off('idle', paint)
      for (const marker of rings) marker.remove()
      if (!map.getStyle()) return
      for (const id of [stroke, halo]) if (map.getLayer(id)) map.removeLayer(id)
      if (map.getSource(source)) map.removeSource(source)
    }
  }, [map, line])
}

const evidence = 'rx-area-paths'
const edge = evidence + '-stroke', border = evidence + '-halo'

// Independent features, with no interpolation between pieces or to a parking.
// A place marker, a selected segment and a mapped route retain their own styles.
export function useAreaPaths(map: LibreMap | undefined, items: readonly Item[]) {
  useEffect(() => {
    if (!map || !items.length) return
    const features = items.flatMap(item => {
      const geometry = segmentLine(item)
      return geometry ? [{ type: 'Feature' as const, properties: { id: item.id }, geometry }] : []
    })
    if (!features.length) return
    const paint = () => {
      if (!map.style || map.getLayer(edge) || !map.getStyle()) return
      if (!map.getSource(evidence)) map.addSource(evidence, {
        type: 'geojson', tolerance: 0, data: { type: 'FeatureCollection', features }
      })
      for (const [id, color, width] of [[border, '#ffffff', 7], [edge, '#00695c', 4]] as const) {
        if (!map.getLayer(id)) map.addLayer({
          id, source: evidence, type: 'line', layout: { 'line-join': 'round' },
          paint: { 'line-color': color, 'line-width': width, 'line-dasharray': [2, 1] }
        }, map.getLayer(halo) ? halo : undefined)
      }
    }
    map.on('style.load', paint)
    map.on('idle', paint)
    paint()
    return () => {
      map.off('style.load', paint)
      map.off('idle', paint)
      if (!map.getStyle()) return
      for (const id of [edge, border]) if (map.getLayer(id)) map.removeLayer(id)
      if (map.getSource(evidence)) map.removeSource(evidence)
    }
  }, [map, items])
}

export function hitAreaPaths(map: LibreMap, { x, y }: { x: number; y: number }, items: readonly Item[]) {
  if (!items.length || !map.getLayer(edge)) return []
  const hits = map.queryRenderedFeatures([[x - 5, y - 5], [x + 5, y + 5]], { layers: [edge] })
  if (!hits.length) return []
  // This consumer runs before MapView resolves markers and count groups.
  // Yield a direct pin hit to that handler, without extending the pin over
  // exposed strokes via the path tolerance or transparent sprite corners.
  const layers = ['rockdev-places', GYM_GROUP_MARKER_LAYER].filter(id => map.getLayer(id))
  if (layers.length && map.queryRenderedFeatures([x, y], { layers })
    .some(feature => hitsPin(map, [x, y], feature, 0))) return []
  const ids = new Set(hits.map(hit => hit.properties.id))
  return items.filter(row => ids.has(row.id)).map(({id, name, kind}) => ({kind:'place' as const,id,name,target:kind}))
}
