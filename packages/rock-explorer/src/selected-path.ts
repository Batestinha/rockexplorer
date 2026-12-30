import { useEffect } from 'react'
import type { Map as LibreMap } from 'maplibre-gl'
import type { Item } from './records'

const source = 'rx-selected-path'
const halo = source + '-halo', stroke = source + '-line', ends = source + '-ends'
const ink = '#c21863'

// A segment is selectable even when no approach uses it. Keep it independent
// of routing, access overlays and other segments, including any across a gap.
export function useSelectedPath(map: LibreMap | undefined, item: Item | undefined) {
  const line = item?.kind === 'PATH_SEGMENT' && item.geometry?.type === 'LineString' ? item.geometry : undefined
  useEffect(() => {
    if (!map || !line || line.coordinates.length < 2) return
    const points = [line.coordinates[0]!, line.coordinates.at(-1)!]
    const paint = () => {
      if (!map.style || map.getLayer(ends) || !map.getStyle()) return
      if (!map.getSource(source)) map.addSource(source, {
        type: 'geojson', tolerance: 0,
        data: { type: 'FeatureCollection', features: [
          { type: 'Feature', properties: {}, geometry: line },
          { type: 'Feature', properties: {}, geometry: { type: 'MultiPoint', coordinates: points } }
        ] }
      })
      for (const [id, color, width] of [[halo, '#ffffff', 9], [stroke, ink, 5]] as const) {
        if (!map.getLayer(id)) map.addLayer({
          id, source, type: 'line', filter: ['==', '$type', 'LineString'],
          layout: { 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width }
        })
      }
      if (!map.getLayer(ends)) map.addLayer({
        id: ends, source, type: 'circle', filter: ['==', '$type', 'Point'],
        paint: { 'circle-radius': 5, 'circle-color': '#ffffff', 'circle-stroke-width': 3, 'circle-stroke-color': ink }
      })
    }
    // A replacement style can drop custom layers. Idle also covers a style
    // diff. Install without waiting for unrelated base tiles.
    map.on('style.load', paint)
    map.on('idle', paint)
    paint()
    return () => {
      map.off('style.load', paint)
      map.off('idle', paint)
      if (!map.getStyle()) return
      for (const id of [ends, stroke, halo]) if (map.getLayer(id)) map.removeLayer(id)
      if (map.getSource(source)) map.removeSource(source)
    }
  }, [map, line])
}
