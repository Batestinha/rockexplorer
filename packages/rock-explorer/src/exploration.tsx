// Exploration on the shared map: the search areas people created and the leads, for people who work in RockDev.
// The shared renderer leaves both to the application, so they are drawn here, over the same map, with the shared
// artwork they always had: the lens for a search area, the amber outline for a lead, each crossed out when busted.
// Busted search areas and busted leads each have their own switch, and both are off until someone turns them on.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { Switch } from '@topomare/ui'
import type { GeoJSONSource, Map as LibreMap } from 'maplibre-gl'
import type { Context } from '@rock/contract'
import { installDemandImages } from '@topomare/rockexplorer/map/demand-images'
import { discoveryMarkerImage, discoveryMarkerImageId } from '@topomare/rockexplorer/map/discovery-marker'
import { MAP_FONT } from '@topomare/rockexplorer/map/map-annotations'
import { loadPlaceArtwork, type PlaceArtworkKey } from '@topomare/rockexplorer/map/place-artwork'
import { markerIconSize, markerScale } from '@topomare/rockexplorer/map/place-layers'
import { mapMarkerImageId, markerImage } from '@topomare/rockexplorer/map/presentation-registry'
import { useRead } from './records'

export interface ExplorationSettings {
  searchAreas: boolean
  leads: boolean
  bustedSearchAreas: boolean
  bustedLeads: boolean
}
export const defaultExploration: ExplorationSettings = { searchAreas: true, leads: false, bustedSearchAreas: false, bustedLeads: false }
const KEY = 'rockdb-exploration-v1'
const listeners = new Set<() => void>()
let current: ExplorationSettings | undefined
export function readExploration(): ExplorationSettings {
  if (current) return current
  let saved: Partial<Record<keyof ExplorationSettings, unknown>> = {}
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {} } catch { /* this session only */ }
  const flag = (key: keyof ExplorationSettings) => typeof saved[key] === 'boolean' ? saved[key] as boolean : defaultExploration[key]
  current = { searchAreas: flag('searchAreas'), leads: flag('leads'), bustedSearchAreas: flag('bustedSearchAreas'), bustedLeads: flag('bustedLeads') }
  return current
}
export function writeExploration(changes: Partial<ExplorationSettings>) {
  current = { ...readExploration(), ...changes }
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* this session only */ }
  for (const listener of listeners) listener()
}
/** The map and the list read the same switches, so what one hides the other hides. */
export function useExplorationSettings(): ExplorationSettings {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, readExploration, () => defaultExploration)
}
/** Who sees exploration at all: people with RockDev access. Climbers keep the map they had. */
export const explores = (ctx: Context) => ctx.development && ctx.access.development

export interface SearchArea {
  id: string; name: string; revision: number; target: 'BOULDER' | 'CLIFF'; state: 'OPEN' | 'COMPLETED' | 'BUSTED'
  location: { type: 'Point'; coordinates: [number, number] } | null
  footprint: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown[] } | null
  exploration: { revision: number; discoveries: number; searched: { share: number | null; squareMetres: number | null; areaSquareMetres: number | null; patches: number } }
  updatedAt: string
}
export interface LeadSummary {
  id: string; target: 'BOULDER' | 'CLIFF'; scope: 'OBJECT' | 'AREA'; areaType: string | null; resolution: string; label: string | null
  location: { type: 'Point'; coordinates: [number, number] }
  geometry?: { type: 'Point' | 'Polygon' | 'MultiPolygon'; coordinates: unknown[] }
}
const areaArtwork = ['COMPLEX_CLUSTER', 'ROCKFALL_RECEIVING', 'EXPOSED_BEDROCK', 'UNCLASSIFIED']
/** The artwork opportunities always had: a boulder, a cliff, or the terrain an area lead is about. */
export function leadArtwork(lead: Pick<LeadSummary, 'target' | 'scope' | 'areaType'>): PlaceArtworkKey {
  if (lead.scope === 'OBJECT') return lead.target === 'CLIFF' ? 'MACHINE_CLIFF' : 'MACHINE_BOULDER'
  return (areaArtwork.includes(lead.areaType ?? '') ? lead.areaType : 'COMPLEX_CLUSTER') as PlaceArtworkKey
}
const searchArtwork = (area: Pick<SearchArea, 'target'>) => area.target === 'CLIFF' ? 'CLIFF_SEARCH_AREA' as const : 'BOULDER_SEARCH_AREA' as const
const leadArtworks: PlaceArtworkKey[] = ['MACHINE_CLIFF', 'MACHINE_BOULDER', ...areaArtwork as PlaceArtworkKey[]]
const LEADS = 'rx-leads', LEAD_SHAPES = 'rx-lead-shapes', AREAS = 'rx-search-areas', AREA_SHAPES = 'rx-search-area-shapes'
const amber = '#e8930c', grey = '#737373', slate = '#334155'
const flag = (name: string) => ['==', ['get', name], true] as unknown as boolean

function addLayers(map: LibreMap) {
  if (map.getSource(LEADS)) return
  const factories = new Map<string, () => ImageData>()
  for (const artwork of leadArtworks) for (const status of ['UNREVIEWED', 'BUSTED'] as const)
    factories.set(discoveryMarkerImageId(artwork, status), () => discoveryMarkerImage(artwork, status))
  for (const artwork of ['BOULDER_SEARCH_AREA', 'CLIFF_SEARCH_AREA'] as const) for (const stage of ['DEVELOPMENT_STARTED', 'BUSTED'] as const)
    factories.set(mapMarkerImageId(artwork, stage), () => markerImage(artwork, stage))
  installDemandImages(map, factories)
  void loadPlaceArtwork().then(() => { if (map.getStyle()) installDemandImages(map, factories, true) }, () => undefined)
  const none = { type: 'FeatureCollection' as const, features: [] }
  for (const id of [AREA_SHAPES, LEAD_SHAPES, AREAS]) map.addSource(id, { type: 'geojson', data: none })
  map.addSource(LEADS, { type: 'geojson', data: none, cluster: true, clusterRadius: 44, clusterMaxZoom: 13 })
  const upright = { 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport' } as const
  map.addLayer({ id: 'rx-lead-fill', type: 'fill', source: LEAD_SHAPES,
    paint: { 'fill-color': ['case', flag('busted'), grey, amber], 'fill-opacity': ['case', flag('selected'), 0.22, 0.1] } })
  map.addLayer({ id: 'rx-lead-line', type: 'line', source: LEAD_SHAPES, layout: { 'line-join': 'round' },
    paint: { 'line-color': ['case', flag('busted'), grey, amber], 'line-width': ['case', flag('selected'), 3, 1.6], 'line-dasharray': [3, 2] } })
  // Search areas draw above leads: someone chose them.
  map.addLayer({ id: 'rx-search-area-fill', type: 'fill', source: AREA_SHAPES,
    paint: { 'fill-color': ['case', flag('busted'), grey, slate], 'fill-opacity': ['case', flag('selected'), 0.2, 0.08] } })
  map.addLayer({ id: 'rx-search-area-line', type: 'line', source: AREA_SHAPES, layout: { 'line-join': 'round' },
    paint: { 'line-color': ['case', flag('busted'), grey, slate], 'line-width': ['case', flag('selected'), 3, 1.8], 'line-dasharray': [3, 2] } })
  map.addLayer({ id: 'rx-lead-cluster', type: 'circle', source: LEADS, filter: ['has', 'point_count'], paint: {
    'circle-color': ['step', ['get', 'point_count'], '#ffc53d', 25, amber, 100, '#d48806'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2,
    'circle-radius': ['step', ['get', 'point_count'], 11, 25, 15, 100, 19] } })
  map.addLayer({ id: 'rx-lead-halo', type: 'circle', source: LEADS, filter: ['!', ['has', 'point_count']],
    paint: { 'circle-radius': markerScale(23 / 44, 17 / 36), 'circle-color': '#102a43', 'circle-opacity': ['case', flag('selected'), 0.9, 0] } })
  map.addLayer({ id: 'rx-lead-symbol', type: 'symbol', source: LEADS, filter: ['!', ['has', 'point_count']],
    layout: { 'icon-image': ['get', 'image'], 'icon-size': markerIconSize, ...upright, 'symbol-sort-key': ['case', flag('selected'), 1, 0] } })
  map.addLayer({ id: 'rx-search-area-halo', type: 'circle', source: AREAS,
    paint: { 'circle-radius': markerScale(23 / 44, 17 / 36), 'circle-color': '#102a43', 'circle-opacity': ['case', flag('selected'), 0.9, 0] } })
  map.addLayer({ id: 'rx-search-area-symbol', type: 'symbol', source: AREAS,
    layout: { 'icon-image': ['get', 'image'], 'icon-size': markerIconSize, ...upright, 'symbol-sort-key': ['case', flag('selected'), 1, 0] } })
  map.addLayer({ id: 'rx-search-area-label', type: 'symbol', source: AREAS,
    layout: { 'text-field': ['get', 'name'], 'text-font': [MAP_FONT], 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, 1.25], 'text-max-width': 10, 'text-padding': 2, 'text-optional': true },
    paint: { 'text-color': '#102a43', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 } })
}
/** A point to hang the marker on when the owner recorded an outline only. */
function anchor(area: SearchArea): [number, number] | null {
  if (area.location) return area.location.coordinates
  const points: number[][] = []
  const walk = (value: unknown) => { if (Array.isArray(value)) { if (typeof value[0] === 'number') points.push(value as number[]); else value.forEach(walk) } }
  walk(area.footprint?.coordinates)
  if (!points.length) return null
  const lon = points.map(point => point[0]!), lat = points.map(point => point[1]!)
  return [(Math.min(...lon) + Math.max(...lon)) / 2, (Math.min(...lat) + Math.max(...lat)) / 2]
}
const collection = <T,>(features: T[]) => ({ type: 'FeatureCollection' as const, features })
export function explorationFeatures(areas: readonly SearchArea[], leads: readonly LeadSummary[], selected: string | null) {
  const areaProperties = (area: SearchArea) => ({ id: area.id, name: area.name, busted: area.state === 'BUSTED', selected: area.id === selected })
  const leadProperties = (lead: LeadSummary) => ({ id: lead.id, busted: lead.resolution === 'BUSTED', selected: lead.id === selected })
  return {
    areas: collection(areas.flatMap(area => { const at = anchor(area); return at ? [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: at },
      properties: { ...areaProperties(area), image: mapMarkerImageId(searchArtwork(area), area.state === 'BUSTED' ? 'BUSTED' : 'DEVELOPMENT_STARTED') } }] : [] })),
    areaShapes: collection(areas.filter(area => area.footprint).map(area => ({ type: 'Feature' as const,
      geometry: area.footprint as { type: 'Polygon'; coordinates: number[][][] }, properties: areaProperties(area) }))),
    leads: collection(leads.map(lead => ({ type: 'Feature' as const, geometry: lead.location, properties: {
      ...leadProperties(lead), image: discoveryMarkerImageId(leadArtwork(lead), lead.resolution === 'BUSTED' ? 'BUSTED' : 'UNREVIEWED') } }))),
    leadShapes: collection(leads.filter(lead => lead.geometry && lead.geometry.type !== 'Point').map(lead => ({ type: 'Feature' as const,
      geometry: lead.geometry as { type: 'Polygon'; coordinates: number[][][] }, properties: leadProperties(lead) })))
  }
}
export type ExplorationHit = { kind: 'area' | 'lead'; id: string } | { kind: 'cluster' }
/** What of the exploration layers lies under a tap, so the map asks before selecting a place beneath it. */
export function explorationHit(map: LibreMap, point: { x: number; y: number }): ExplorationHit | null {
  const layers = ['rx-search-area-symbol', 'rx-lead-symbol', 'rx-lead-cluster'].filter(id => map.getLayer(id))
  if (!layers.length) return null
  const reach = 6
  const hits = map.queryRenderedFeatures([[point.x - reach, point.y - reach], [point.x + reach, point.y + reach]], { layers })
  for (const layer of layers) {
    const hit = hits.find(feature => feature.layer.id === layer)
    if (!hit) continue
    if (layer === 'rx-lead-cluster') return { kind: 'cluster' }
    const id = hit.properties?.id
    if (typeof id === 'string') return { kind: layer === 'rx-lead-symbol' ? 'lead' : 'area', id }
  }
  return null
}

/** Search areas and leads in view, drawn over the shared map. Busted ones come only when their own switch is on. */
export function ExplorationLayers({ ctx, map, active, box, selected }: { ctx: Context; map: LibreMap | undefined; active: boolean; box: string
  /** The search area or lead whose tool is open. */
  selected: string | null }) {
  const settings = useExplorationSettings()
  const shown = active && explores(ctx)
  const wantAreas = shown && (settings.searchAreas || settings.bustedSearchAreas)
  const areaRead = useRead<{ areas: SearchArea[] }>(ctx, wantAreas
    ? '/development/v1/rockdev/search-areas?' + new URLSearchParams({ busted: String(settings.bustedSearchAreas) }) : null, { acrossRefresh: true })
  const allAreas = areaRead.data?.areas
  const areas = useMemo(() => wantAreas ? (allAreas ?? []).filter(area => area.state === 'BUSTED' ? settings.bustedSearchAreas : settings.searchAreas) : [],
    [allAreas, wantAreas, settings.searchAreas, settings.bustedSearchAreas])
  const wantLeads = shown && (settings.leads || settings.bustedLeads) && !!box
  const [west = '', south = '', east = '', north = ''] = box.split(',')
  const leadRead = useRead<{ leads: LeadSummary[]; nextCursor: string | null }>(ctx, wantLeads ? '/development/v1/rockdev/leads?' + new URLSearchParams({
    west, south, east, north, shapes: 'true', limit: '500', busted: String(settings.bustedLeads) }) : null, { retainWhileLoading: 'leads', acrossRefresh: true })
  const allLeads = leadRead.data?.leads
  const leads = useMemo(() => wantLeads ? (allLeads ?? []).filter(lead => lead.resolution === 'BUSTED' ? settings.bustedLeads : settings.leads) : [],
    [allLeads, wantLeads, settings.leads, settings.bustedLeads])
  useEffect(() => {
    if (!map) return
    // The layers stay with the map once added and are emptied when nothing is shown: taking symbol layers out of a
    // style while it is placing labels breaks the placement.
    const data = explorationFeatures(shown ? areas : [], shown ? leads : [], selected)
    const set = (id: string, features: object) => (map.getSource(id) as GeoJSONSource | undefined)?.setData(features as never)
    const draw = () => {
      try {
        if (shown) addLayers(map)
        set(AREAS, data.areas); set(AREA_SHAPES, data.areaShapes); set(LEADS, data.leads); set(LEAD_SHAPES, data.leadShapes)
      } catch { /* The style is between two states; the next styledata event redraws. */ }
    }
    draw()
    if (!shown) return
    // A style can announce itself in the middle of a frame. A symbol layer added there is asked for its labels
    // before the style has worked out its layout, so the layers are put back after the frame instead.
    let pending = 0
    const later = () => { if (!pending) pending = window.setTimeout(() => { pending = 0; draw() }, 0) }
    map.on('styledata', later)
    return () => { map.off('styledata', later); window.clearTimeout(pending) }
  }, [map, shown, areas, leads, selected])
  const more = wantLeads && leadRead.data?.nextCursor
  return <>
    <span hidden data-search-areas={areas.length} data-search-areas-busted={areas.filter(area => area.state === 'BUSTED').length}
      data-leads-shown={leads.length} data-leads-busted={leads.filter(lead => lead.resolution === 'BUSTED').length} />
    {more && <span className="rx-lead-key" role="status">{ctx.t('Showing the 500 most promising leads in view · zoom in for all',
      'A mostrar as 500 pistas mais promissoras na vista · aproxime para ver todas')}</span>}
  </>
}

/** The switches, in the map's Layers panel. */
export function ExplorationControls({ ctx }: { ctx: Context }) {
  const { t } = ctx
  const settings = useExplorationSettings()
  if (!explores(ctx)) return null
  const row = (key: keyof ExplorationSettings, label: string) => <div className="map-tool-toggle">
    <span>{label}</span><Switch size="small" aria-label={label} checked={settings[key]} onChange={value => writeExploration({ [key]: value })} />
  </div>
  return <section className="legend-control-section rx-exploration" aria-label={t('Exploration', 'Exploração')} data-exploration-controls>
    <strong>{t('Exploration', 'Exploração')}</strong>
    {row('searchAreas', t('Search areas', 'Áreas de procura'))}
    {row('leads', t('Leads', 'Pistas'))}
    {row('bustedSearchAreas', t('Show busted search areas', 'Mostrar áreas de procura sem interesse'))}
    {row('bustedLeads', t('Show busted leads', 'Mostrar pistas sem interesse'))}
  </section>
}
