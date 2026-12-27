import {legendMetadata} from '@topomare/rockexplorer/map/legend-layer'
import { mapSourceFeatures } from '@topomare/rockexplorer/map/source-data'
import {PinLayout,reservePlace,hitsPin,discoveryFootprint} from '@topomare/rockexplorer/map/marker-layout'
import {leadKeys,leadGroupKey,leadKey,type LeadArtwork} from '@topomare/rockexplorer/map/lead-artwork'
import {ObjectIcon} from '@topomare/rockexplorer/ObjectIcon'
// Exploration on the shared map: the search areas people created and the leads, for people who work in RockDev.
// The shared renderer leaves both to the application, so they are drawn here, over the same map, with the shared
// artwork they always had: the lens for a search area, the amber outline for a lead, each crossed out when busted.
// Busted search areas and busted leads each have their own switch, and both are off until someone turns them on.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Button, Switch } from '@topomare/ui'
import type { GeoJSONSource, Map as LibreMap } from 'maplibre-gl'
import type { Context } from '@rock/contract'
import { installMarkerImages } from '@topomare/rockexplorer/map/demand-images'
import { discoveryMarkerImage, discoveryMarkerImageId } from '@topomare/rockexplorer/map/discovery-marker'
import { MAP_FONT } from '@topomare/rockexplorer/map/map-annotations'
import { MARKER_IMAGE_CSS_PIXELS, loadPlaceArtwork, markerDisplaySize, type PlaceArtworkKey } from '@topomare/rockexplorer/map/place-artwork'
import { discoveryNodes, type DiscoveryNode, type DiscoveryItem } from '@topomare/rockexplorer/map/marker-collapse'
import { compactCount, groupImageFactory, discoveryGroupImageId } from '@topomare/rockexplorer/map/group-artwork'
import { containerCamera, type ContainerScreen } from '@topomare/rockexplorer/map/container-zoom'
import { mapContainerScreen } from '@topomare/rockexplorer/map/selection-camera'
import { useAdministrativePlaces } from '@topomare/rockexplorer/map/administrative-places'
import type { AdministrativeAssignment } from '@topomare/rockexplorer/map/administrative-areas'
import { groupIconSize, markerIconSize, markerScale } from '@topomare/rockexplorer/map/place-layers'
import { mapMarkerImageId, markerImage } from '@topomare/rockexplorer/map/presentation-registry'
import { useRead } from './records'

export type LeadSort = 'DEFAULT' | 'CONFIDENCE' | 'DISTANCE' | 'HEIGHT' | 'AREA' | 'POTENTIAL' | 'ACCESSIBILITY' | 'UNCERTAINTY' | 'NEWEST'
/** What of exploration is drawn, and which leads are wanted. The map and the list read the same choices. */
export type MapFocus='explore'|'discovery'|'all'
export interface ExplorationSettings {
  focus?:MapFocus
  searchAreas: boolean
  /** Leads about one boulder, about one cliff, and about terrain worth searching: each its own layer. */
  boulderLeads: boolean
  cliffLeads: boolean
  searchTerrain: boolean
  /** Ground people recorded as searched. */
  searched: boolean
  /** Where the installed datasets have data. */
  datasets: boolean
  /** How far analysis has come, cell by cell. */
  processing: boolean
  bustedSearchAreas: boolean
  bustedLeads: boolean
  /** Areas that were completed and leads that were confirmed, beside the open ones. */
  closed: boolean
  source: string
  minimumConfidence: number
  minimumHeightMetres: number
  minimumAreaSquareMetres: number
  visited: 'any' | 'unsearched' | 'searched'
  evidence: 'any' | 'detected' | 'imported' | 'reported' | 'several'
  sort: LeadSort
}
export const defaultExploration: ExplorationSettings = { focus:'all',searchAreas: true, boulderLeads: false, cliffLeads: false, searchTerrain: false, searched: false, datasets: false, processing: false,
  bustedSearchAreas: false, bustedLeads: false, closed: false, source: '', minimumConfidence: 0, minimumHeightMetres: 0, minimumAreaSquareMetres: 0,
  visited: 'any', evidence: 'any', sort: 'DEFAULT' }
const KEY = 'rockdb-exploration-v2', EARLIER = 'rockdb-exploration-v1'
const listeners = new Set<() => void>()
let current: ExplorationSettings | undefined
const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T) => allowed.includes(value as T) ? value as T : fallback
export function readExploration(): ExplorationSettings {
  if (current) return current
  let saved: Record<string, unknown> = {}
  try {
    const stored = localStorage.getItem(KEY)
    if (stored) saved = JSON.parse(stored) ?? {}
    else {
      // The one Leads switch of the first version stood for all three kinds.
      const earlier = JSON.parse(localStorage.getItem(EARLIER) ?? '{}') ?? {}
      saved = { ...earlier, ...(typeof earlier.leads === 'boolean' ? { boulderLeads: earlier.leads, cliffLeads: earlier.leads, searchTerrain: earlier.leads } : {}) }
    }
  } catch { /* this session only */ }
  const flag = (key: keyof ExplorationSettings) => typeof saved[key] === 'boolean' ? saved[key] as boolean : defaultExploration[key] as boolean
  const amount = (key: keyof ExplorationSettings, most: number) => typeof saved[key] === 'number' && Number.isFinite(saved[key]) ? Math.min(most, Math.max(0, saved[key] as number)) : 0
  current = { focus:pick<MapFocus>(saved.focus,['explore','discovery','all'],'all'),searchAreas: flag('searchAreas'), boulderLeads: flag('boulderLeads'), cliffLeads: flag('cliffLeads'), searchTerrain: flag('searchTerrain'), searched: flag('searched'),
    datasets: flag('datasets'), processing: flag('processing'), bustedSearchAreas: flag('bustedSearchAreas'), bustedLeads: flag('bustedLeads'), closed: flag('closed'),
    source: typeof saved.source === 'string' && /^[A-Za-z][A-Za-z0-9_.:-]{1,80}$/.test(saved.source) ? saved.source : '',
    minimumConfidence: amount('minimumConfidence', 1), minimumHeightMetres: amount('minimumHeightMetres', 2000), minimumAreaSquareMetres: amount('minimumAreaSquareMetres', 1e9),
    visited: pick(saved.visited, ['any', 'unsearched', 'searched'], 'any'), evidence: pick(saved.evidence, ['any', 'detected', 'imported', 'reported', 'several'], 'any'),
    sort: pick<LeadSort>(saved.sort, ['DEFAULT', 'CONFIDENCE', 'DISTANCE', 'HEIGHT', 'AREA', 'POTENTIAL', 'ACCESSIBILITY', 'UNCERTAINTY', 'NEWEST'], 'DEFAULT') }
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
/** Which kinds of lead are switched on. With none on, busted leads of every kind still come when their switch asks. */
const kindsOn = (settings: ExplorationSettings) => settings.boulderLeads || settings.cliffLeads || settings.searchTerrain
export const wantsLeads = (settings: ExplorationSettings) => kindsOn(settings) || settings.bustedLeads
export function showsLead(settings: ExplorationSettings, lead: Pick<LeadSummary, 'target' | 'scope' | 'resolution'>) {
  const kind = lead.scope === 'AREA' ? settings.searchTerrain : lead.target === 'CLIFF' ? settings.cliffLeads : settings.boulderLeads
  if (lead.resolution === 'BUSTED') return settings.bustedLeads && (kind || !kindsOn(settings))
  return kind && (lead.resolution === 'OPEN' || settings.closed)
}
/** How many of the lead filters narrow the result. */
export const leadFilterCount = (settings: ExplorationSettings) => [settings.source !== '', settings.minimumConfidence > 0, settings.minimumHeightMetres > 0,
  settings.minimumAreaSquareMetres > 0, settings.visited !== 'any', settings.evidence !== 'any', settings.closed].filter(Boolean).length
/** The read for the leads in a box, as the switches and filters ask. The service narrows; kinds it cannot narrow in
 * one read are narrowed again on arrival. */
export function leadQuery(settings: ExplorationSettings, box: readonly [string, string, string, string], more: Record<string, string> = {}) {
  const [west, south, east, north] = box
  const query = new URLSearchParams({ west, south, east, north, busted: String(settings.bustedLeads), ...more })
  if (kindsOn(settings)) {
    if (!settings.searchTerrain) {
      query.set('scope', 'OBJECT')
      if (settings.boulderLeads !== settings.cliffLeads) query.set('target', settings.cliffLeads ? 'CLIFF' : 'BOULDER')
    } else if (!settings.boulderLeads && !settings.cliffLeads) query.set('scope', 'AREA')
  }
  if (settings.closed) query.set('resolved', 'true')
  if (settings.source) query.set('sources', settings.source)
  if (settings.minimumConfidence > 0) query.set('minimumConfidence', String(settings.minimumConfidence))
  if (settings.minimumHeightMetres > 0) query.set('minimumHeightMetres', String(settings.minimumHeightMetres))
  if (settings.minimumAreaSquareMetres > 0) query.set('minimumAreaSquareMetres', String(settings.minimumAreaSquareMetres))
  if (settings.visited !== 'any') query.set('exploration', settings.visited)
  if (settings.evidence !== 'any') query.set('evidence', settings.evidence)
  return query
}
/** Who sees exploration at all: people with RockDev access. Climbers keep the map they had. */
export const explores = (ctx: Context) => ctx.development && ctx.access.development

export interface SearchArea {
  id: string; name: string; revision: number; target: 'BOULDER' | 'CLIFF'; state: 'OPEN' | 'COMPLETED' | 'BUSTED'
  location: { type: 'Point'; coordinates: [number, number] } | null
  footprint: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown[] } | null
  exploration: { revision: number; discoveries: number; searched: { share: number | null; squareMetres: number | null; areaSquareMetres: number | null; patches: number } }
  searchedGround?: { id: string; whole: boolean; geometry: Shape | null }[]
  updatedAt: string
}
type Shape = { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown[] }
export interface LeadSummary {
  id: string; target: 'BOULDER' | 'CLIFF'; scope: 'OBJECT' | 'AREA'; areaType: string | null; resolution: string; label: string | null
  location: { type: 'Point'; coordinates: [number, number] }
  geometry?: { type: 'Point' | 'Polygon' | 'MultiPolygon'; coordinates: unknown[] }
  confidence?: number | null; heightMetres?: number | null; areaSquareMetres?: number | null; potential?: number | null; accessibility?: number | null
  uncertainty?: number | null; distanceMetres?: number; sources?: string[]; evidenceCount?: number; findingCount?: number; discoveryCount?: number
  searched?: { share: number | null }; createdAt?: string
}
/** The artwork opportunities always had: a boulder, a cliff, or the terrain an area lead is about. */
export function leadArtwork(lead: Pick<LeadSummary, 'target' | 'scope' | 'areaType'>): LeadArtwork {
  return leadKey(lead.target,lead.scope === 'AREA' ? lead.areaType ?? 'UNCLASSIFIED' : null)
}
const searchArtwork = (area: Pick<SearchArea, 'target'>) => area.target === 'CLIFF' ? 'CLIFF_SEARCH_AREA' as const : 'BOULDER_SEARCH_AREA' as const
const LEAD_GROUPS = 'rx-lead-groups', LEADS = 'rx-leads', LEAD_SHAPES = 'rx-lead-shapes', AREAS = 'rx-search-areas', AREA_GROUPS = 'rx-search-area-groups', AREA_SHAPES = 'rx-search-area-shapes', SEARCHED = 'rx-searched', DATA = 'rx-data-coverage', CELLS = 'rx-processing'
const amber = '#e8930c', grey = '#737373', slate = '#334155', green = '#2f855a', blue = '#2b6cb0', teal = '#0f766e', red = '#b42318'
const flag = (name: string) => ['==', ['get', name], true] as unknown as boolean

function addLayers(map: LibreMap) {
  if (map.getSource(LEADS)) return
  const factories = new Map<string, () => ImageData>()
  for (const artwork of leadKeys) for (const status of ['UNREVIEWED', 'BUSTED'] as const)
    factories.set(discoveryMarkerImageId(artwork, status), () => discoveryMarkerImage(artwork, status))
  for (const artwork of ['BOULDER_SEARCH_AREA', 'CLIFF_SEARCH_AREA'] as const) for (const stage of ['DEVELOPMENT_STARTED', 'BUSTED'] as const)
    factories.set(mapMarkerImageId(artwork, stage), () => markerImage(artwork, stage))
  installMarkerImages(map, factories)
  void loadPlaceArtwork().then(() => { if (map.getStyle()) installMarkerImages(map, factories, true) }, () => undefined)
  const none = { type: 'FeatureCollection' as const, features: [] }
  for (const id of [DATA, CELLS, AREA_SHAPES, LEAD_SHAPES, SEARCHED, AREAS, AREA_GROUPS, LEADS, LEAD_GROUPS]) map.addSource(id, { type: 'geojson', data: none })
  const upright = { 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport' } as const
  // Underneath everything: where the installed datasets reach.
  map.addLayer({ id: 'rx-data-coverage-fill', type: 'fill', source: DATA, paint: { 'fill-color': blue, 'fill-opacity': 0.06 } })
  map.addLayer({ id: 'rx-data-coverage-line', metadata:legendMetadata({overlay:DATA,key:DATA,title:'Dataset coverage',color:blue}), type: 'line', source: DATA, paint: { 'line-color': blue, 'line-width': 1.2, 'line-opacity': 0.7 } })
  // Analysis, cell by cell: finished ground is tinted, waiting ground only outlined, failed ground marked.
  const stages = {COMPLETED:{color:teal,value:'Completed'},RUNNING:{color:blue,value:'Running'},FAILED:{color:red,value:'Failed'}}
  const cellColour = ['match', ['get', 'state'], ...Object.entries(stages).flatMap(([state,item])=>[state,item.color]), grey] as unknown as string
  map.addLayer({ id: 'rx-processing-fill', type: 'fill', source: CELLS,
    paint: { 'fill-color': cellColour, 'fill-opacity': ['match', ['get', 'state'], 'COMPLETED', 0.16, 'RUNNING', 0.22, 'FAILED', 0.2, 0.03] } })
  map.addLayer({ id: 'rx-processing-line', metadata:legendMetadata({id:CELLS,title:'Analysis coverage',classes:{...stages,other:{value:'Waiting',color:grey}}}), type: 'line', source: CELLS,
    paint: { 'line-color': cellColour, 'line-opacity': 0.75, 'line-width': ['case', flag('prioritised'), 2.4, 0.8], 'line-dasharray': [2, 2] } })
  map.addLayer({ id: 'rx-lead-fill', type: 'fill', source: LEAD_SHAPES,
    paint: { 'fill-color': ['case', flag('busted'), grey, amber], 'fill-opacity': ['case', flag('selected'), 0.22, 0.1] } })
  map.addLayer({ id: 'rx-lead-line', type: 'line', source: LEAD_SHAPES, layout: { 'line-join': 'round' },
    paint: { 'line-color': ['case', flag('busted'), grey, amber], 'line-width': ['case', flag('selected'), 3, 1.6], 'line-dasharray': [3, 2] } })
  // Search areas draw above leads: someone chose them.
  map.addLayer({ id: 'rx-search-area-fill', type: 'fill', source: AREA_SHAPES,
    paint: { 'fill-color': ['case', flag('busted'), grey, slate], 'fill-opacity': ['case', flag('selected'), 0.2, 0.08] } })
  map.addLayer({ id: 'rx-search-area-line', type: 'line', source: AREA_SHAPES, layout: { 'line-join': 'round' },
    paint: { 'line-color': ['case', flag('busted'), grey, slate], 'line-width': ['case', flag('selected'), 3, 1.8], 'line-dasharray': [3, 2] } })
  // Ground people searched lies over the outlines it belongs to.
  map.addLayer({ id: 'rx-searched-fill', metadata:legendMetadata({overlay:SEARCHED,key:SEARCHED,title:'Searched ground',color:green}), type: 'fill', source: SEARCHED, paint: { 'fill-color': green, 'fill-opacity': 0.28 } })
  map.addLayer({ id: 'rx-searched-line', type: 'line', source: SEARCHED, paint: { 'line-color': green, 'line-width': 1.4 } })
  map.addLayer({ id: 'rx-lead-cluster', metadata:legendMetadata('lead'), type: 'symbol', source: LEAD_GROUPS,
    layout: { 'icon-image': ['get', 'image'], 'icon-size': groupIconSize, 'icon-offset': ['get', 'offset'], ...upright } })
  map.addLayer({ id: 'rx-lead-halo', type: 'circle', source: LEADS,
    paint: { 'circle-radius': markerScale(23 / 44, 17 / 36), 'circle-color': '#102a43', 'circle-opacity': ['case', flag('selected'), 0.9, 0] } })
  map.addLayer({ id: 'rx-lead-symbol', metadata:legendMetadata('lead'), type: 'symbol', source: LEADS,
    layout: { 'icon-image': ['get', 'image'], 'icon-size': markerIconSize, 'icon-offset': ['get','offset'], ...upright, 'symbol-sort-key': ['case', flag('selected'), 1, 0] } })
  map.addLayer({ id: 'rx-search-area-halo', type: 'circle', source: AREAS,
    paint: { 'circle-radius': markerScale(23 / 44, 17 / 36), 'circle-color': '#102a43', 'circle-opacity': ['case', flag('selected'), 0.9, 0] } })
  map.addLayer({ id: 'rx-search-area-symbol', metadata:legendMetadata('search'), type: 'symbol', source: AREAS,
    layout: { 'icon-image': ['get', 'image'], 'icon-size': markerIconSize, 'icon-offset': ['get','offset'], ...upright, 'symbol-sort-key': ['case', flag('selected'), 1, 0] } })
  // Search areas whose markers would overlap stand as one lens with their count; far out, one per country or region,
  // beside that area's places.
  map.addLayer({ id: 'rx-search-area-group', metadata:legendMetadata('search'), type: 'symbol', source: AREA_GROUPS,
    layout: { 'icon-image': ['get', 'image'], 'icon-size': groupIconSize, 'icon-offset': ['get', 'offset'], ...upright } })
  map.addLayer({ id: 'rx-search-area-label', type: 'symbol', source: AREAS, minzoom:13,
    filter:['!', ['boolean',['get','shifted'],false]],
    layout: { 'text-field': ['get', 'name'], 'text-font': [MAP_FONT], 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, 2.45], 'text-max-width': 10, 'text-padding': 2, 'text-optional': true },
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
  const leadProperties = (lead: LeadSummary) => ({ id: lead.id, name:lead.label, target:lead.target, areaType:lead.scope==='AREA'?lead.areaType??'UNCLASSIFIED':null, busted: lead.resolution === 'BUSTED', selected: lead.id === selected })
  return {
    areaShapes: collection(areas.filter(area => area.footprint).map(area => ({ type: 'Feature' as const,
      geometry: area.footprint as { type: 'Polygon'; coordinates: number[][][] }, properties: areaProperties(area) }))),
    leads: collection(leads.map(lead => {
      const artwork=leadArtwork(lead)
      return {type:'Feature' as const,geometry:lead.location,properties:{
        ...leadProperties(lead),artwork,offset:[0,0],image:discoveryMarkerImageId(artwork,lead.resolution==='BUSTED'?'BUSTED':'UNREVIEWED')
      }}
    })),
    leadShapes: collection(leads.filter(lead => lead.geometry && lead.geometry.type !== 'Point').map(lead => ({ type: 'Feature' as const,
      geometry: lead.geometry as { type: 'Polygon'; coordinates: number[][][] }, properties: leadProperties(lead) })))
  }
}
/** The search-area markers as they stand at one zoom. Markers that would overlap join one counted group, by the rule
 * every marker on the shared map groups by (marker-collapse discoveryNodes): each family with itself only, far out one
 * per country or region, and parting at the zoom where the members no longer touch. The open area always stands alone. */
export function searchAreaMarkers(areas: readonly SearchArea[], selected: string | null, zoom: number, screen?: ContainerScreen,
  assignments: ReadonlyMap<string, AdministrativeAssignment> = new Map()) {
  const byId = new Map(areas.map(area => [area.id, area]))
  const single = (area: SearchArea, at: [number, number]) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: at },
    properties: { offset:[0,0], id: area.id, name: area.name, target:area.target, busted: area.state === 'BUSTED', selected: area.id === selected,
      image: mapMarkerImageId(searchArtwork(area), area.state === 'BUSTED' ? 'BUSTED' : 'DEVELOPMENT_STARTED') } })
  const singles: ReturnType<typeof single>[] = [], items: DiscoveryItem[] = []
  for (const area of areas) {
    const at = anchor(area)
    if (!at) continue
    if (area.id === selected) singles.push(single(area, at))
    else items.push({ key: area.id, family: 'SEARCH_AREA', point: at, weight: 1, administrative: assignments.get(area.id) })
  }
  const groups = []
  for (const node of discoveryNodes(items, zoom, { screen })) {
    if (node.kind === 'SINGLE') { const area = byId.get(node.key); if (area) singles.push(single(area, node.point)); continue }
    groups.push(discoveryGroup(node,zoom))
  }
  return { singles: collection(singles), groups: collection(groups) }
}

function discoveryGroup(node:DiscoveryNode, zoom:number, artwork?:LeadArtwork) {
  const label=compactCount(node.count)
  const family=node.family==='CANDIDATE'?'OPPORTUNITY':'SEARCH_AREA'
  return {type:'Feature' as const,geometry:{type:'Point' as const,coordinates:node.point},properties:{
    key:node.key,count:node.count,label,artwork,selected:false,image:discoveryGroupImageId(family,label,false,artwork),
    offset:node.offset.map(px=>px*MARKER_IMAGE_CSS_PIXELS/Math.max(40,markerDisplaySize(zoom))),
    opensAt:node.nextExpansionZoom??-1,west:node.bounds[0][0],south:node.bounds[0][1],east:node.bounds[1][0],north:node.bounds[1][1],
    members:JSON.stringify(node.itemKeys)
  }}
}

// Keep each family independently selectable. Reserve the actual rendered
// places first, including the count and stage positions.
function arrangeOverview(map:LibreMap, areas:ReturnType<typeof searchAreaMarkers>, leads:ReturnType<typeof leadMarkers>){
  const zoom=map.getZoom()
  const {clientWidth:w,clientHeight:h}=map.getContainer()
  const layout=new PinLayout(w,h)
  for(const f of mapSourceFeatures(map.getSource<GeoJSONSource>('rockdev-places'))){
    reservePlace(layout,map,f)
  }
  const singles=[...areas.singles.features,...leads.singles.features]
  for(const f of singles)if(f.properties.selected)layout.reserve(map.project(f.geometry.coordinates),discoveryFootprint(f.properties,zoom),0)
  for(const f of [...areas.singles.features,...areas.groups.features,...leads.groups.features,...leads.singles.features]){
    if(f.properties.selected)continue
    const pin=discoveryFootprint(f.properties,zoom)
    const [dx,dy]=layout.reserve(map.project(f.geometry.coordinates),pin,pin.count?78:48)
    Object.assign(f.properties,{shifted:!!(dx||dy)})
    f.properties.offset=[dx*MARKER_IMAGE_CSS_PIXELS/pin.size,dy*MARKER_IMAGE_CSS_PIXELS/pin.size]
  }
}

export function leadMarkers(features:ReturnType<typeof explorationFeatures>['leads'],zoom:number,screen?:ContainerScreen){
  const items:DiscoveryItem[]=features.features.filter(f=>!f.properties.selected).map(f=>({
    key:f.properties.id,family:'CANDIDATE',point:f.geometry.coordinates,weight:1
  }))
  const nodes=discoveryNodes(items,zoom,{screen,leadOverview:true})
  const faces=new Map(features.features.map(f=>[f.properties.id,f.properties.artwork]))
  const visible=new Set(nodes.filter(n=>n.kind==='SINGLE').map(n=>n.key))
  return {singles:collection(features.features.filter(f=>f.properties.selected||visible.has(f.properties.id)).map(f=>({
      ...f,properties:{...f.properties}
    }))),
    groups:collection(nodes.filter(n=>n.kind==='GROUP').map(n=>discoveryGroup(n,zoom,leadGroupKey(n.itemKeys,faces))))}
}

export type Choice={kind:'area'|'lead'|'place';id:string;name:string;target:string;areaType?:string|null;busted?:boolean;mix?:unknown;artwork?:PlaceArtworkKey|undefined}
type GroupHit={opensAt:number|null;bounds:[[number,number],[number,number]]}
const membersByMap=new WeakMap<LibreMap,Map<string,Choice>>()
export function openSearchAreaGroup(map: LibreMap, hit: GroupHit): boolean {
  const limit = map.getMaxZoom(), zoom = map.getZoom()
  if(hit.opensAt===null || hit.opensAt>limit || zoom>=limit-.01)return false
  const camera = containerCamera({ bounds: hit.bounds, nextExpansionZoom: hit.opensAt }, mapContainerScreen(map), 'open', limit, zoom)
  if (!camera) return false
  map.easeTo({ center: camera.center, zoom: Math.min(limit, Math.max(camera.zoom, zoom + 0.5)) })
  return true
}

/** Leave ordinary place hits to the shared map. Multiple discovery hits or unsplittable groups
 * open a list, using only records from the current filtered feed. */
export function explorationHit(map: LibreMap, point: { x: number; y: number }) {
  const records=membersByMap.get(map)
  if(!records?.size)return null
  const layers=['rx-search-area-symbol','rx-search-area-group','rx-lead-symbol','rx-lead-cluster','rockdev-places'].filter(id=>map.getLayer(id))
  if (!layers.length) return null
  const reach=6
  const hits=map.queryRenderedFeatures([[point.x-reach,point.y-reach],[point.x+reach,point.y+reach]],{layers})
  const choices=new Map<string,Choice>()
  let discovery=false,group:GroupHit|undefined
  for(const hit of hits){
    if(!hitsPin(map,point,hit,reach))continue
    const p=hit.properties??{},layer=hit.layer.id
    if(layer==='rockdev-places'){
      if(p.id)choices.set('place:'+p.id,{kind:'place',id:p.id,name:p.name,target:p.kind,mix:p.disciplineMix,artwork:p.placeArtwork})
      continue
    }
    const kind=layer.startsWith('rx-lead')?'lead':'area'
    const multiple=layer==='rx-lead-cluster'||layer==='rx-search-area-group'
    let ids:unknown=[p.id]
    if(multiple){
      try{ids=typeof p.members==='string'?JSON.parse(p.members):p.members}catch{continue}
    }
    if(!Array.isArray(ids))continue
    for(const id of ids){
      const key=kind+':'+id,record=records.get(key)
      if(!record)continue
      discovery=true
      choices.set(key,record)
    }
    if(multiple&&!group){
      group={opensAt:p.opensAt>=0?p.opensAt:null,bounds:[[p.west,p.south],[p.east,p.north]]}
    }
  }
  return discovery?{choices:[...choices.values()],group}:null
}

interface Region { id: string; title: string; bounds: [number, number, number, number] }
/** Where the active datasets of the regions in view have data. Read once per region and kept while the map is open. */
function useDatasetCoverage(ctx: Context, wanted: boolean, box: string) {
  const regions = useRead<{ regions: Region[] }>(ctx, wanted ? '/development/v1/rockdev/geography/catalogue' : null, { acrossRefresh: true })
  const [coverage, setCoverage] = useState<Record<string, object[]>>({})
  const [west, south, east, north] = box.split(',').map(Number)
  const inView = useMemo(() => wanted && box ? (regions.data?.regions ?? []).filter(region =>
    region.bounds[0] <= east! && region.bounds[2] >= west! && region.bounds[1] <= north! && region.bounds[3] >= south!).slice(0, 6).map(region => region.id) : [],
  [wanted, box, regions.data])
  const missing = inView.filter(id => !(id in coverage)).join(',')
  useEffect(() => {
    if (!missing) return
    let live = true
    for (const id of missing.split(',')) void ctx.request<{ features?: object[] }>('/development/v1/rockdev/geography/catalogue/regions/' + encodeURIComponent(id) + '/coverage')
      .then(answer => { if (live) setCoverage(old => ({ ...old, [id]: answer.features ?? [] })) }, () => { if (live) setCoverage(old => ({ ...old, [id]: [] })) })
    return () => { live = false }
  }, [missing, ctx.request])
  return useMemo(() => inView.flatMap(id => coverage[id] ?? []), [inView, coverage])
}

/** Search areas and leads in view, drawn over the shared map. Busted ones come only when their own switch is on. */
export function ExplorationLayers({ ctx, map, active, box, selected, lead }: { ctx: Context; map: LibreMap | undefined; active: boolean; box: string
  /** The search area or lead whose tool is open. */
  selected: string | null
  /** Whether what is open is a lead: it is then drawn even while its layer is off, and brought into view. */
  lead?: boolean }) {
  const settings = useExplorationSettings()
  const probe = useRef<HTMLSpanElement>(null)
  const shown = active && explores(ctx) && (settings.focus!=='explore'||!!selected)
  const wantAreas = shown && (settings.focus!=='explore'||!lead) && (settings.searchAreas || settings.bustedSearchAreas)
  const areaRead = useRead<{ areas: SearchArea[] }>(ctx, wantAreas
    ? '/development/v1/rockdev/search-areas?' + new URLSearchParams({ busted: String(settings.bustedSearchAreas), completed: String(settings.closed) }) : null, { acrossRefresh: true })
  const allAreas = areaRead.data?.areas
  const areas = useMemo(() => wantAreas ? (allAreas ?? []).filter(area => area.state === 'BUSTED' ? settings.bustedSearchAreas : settings.searchAreas) : [],
    [allAreas, wantAreas, settings.searchAreas, settings.bustedSearchAreas])
  // Their countries and regions, so that far out they collapse where the places do.
  const anchored = useMemo(() => areas.flatMap(area => { const at = anchor(area); return at ? [{ placeId: area.id, labelPoint: { coordinates: at } }] : [] }), [areas])
  const located = useAdministrativePlaces(anchored, ctx.lang.startsWith('pt') ? 'pt' : 'en')
  const assignments = useMemo(() => new Map(located.flatMap(place => place.administrative ? [[place.placeId, place.administrative] as const] : [])), [located])
  const wantLeads = shown && settings.focus!=='explore' && wantsLeads(settings) && !!box
  const [west = '', south = '', east = '', north = ''] = box.split(',')
  const leadRead = useRead<{ leads: LeadSummary[]; nextCursor: string | null }>(ctx, wantLeads ? '/development/v1/rockdev/leads?' +
    leadQuery(settings, [west, south, east, north], { shapes: 'true', limit: '500' }) : null, { retainWhileLoading: 'leads', acrossRefresh: true })
  const allLeads = leadRead.data?.leads
  // The lead whose dossier is open is on the map whatever the switches say.
  const listed = !!selected && !!lead && (allLeads ?? []).some(item => item.id === selected && showsLead(settings, item))
  const openRead = useRead<{ lead: LeadSummary }>(ctx, shown && selected && lead && !listed ? '/development/v1/rockdev/leads/' + encodeURIComponent(selected) : null, { acrossRefresh: true })
  const opened = selected && lead && openRead.data?.lead.id === selected ? openRead.data.lead : undefined
  const leads = useMemo(() => {
    const visible = wantLeads ? (allLeads ?? []).filter(item => showsLead(settings, item)) : []
    return opened && !visible.some(item => item.id === opened.id) ? [...visible, opened] : visible
  }, [allLeads, wantLeads, settings, opened])
  const groundRead = useRead<{ patches: { id: string; geometry: Shape }[]; limited: boolean }>(ctx, shown && settings.searched && box
    ? '/development/v1/rockdev/leads/searched?' + new URLSearchParams({ west, south, east, north }) : null, { retainWhileLoading: 'patches', acrossRefresh: true })
  // Search areas carry their own searched patches; a patch that covers all of its area has the area's shape.
  const searched = useMemo(() => !shown || !settings.searched ? [] : [
    ...areas.flatMap(area => (area.searchedGround ?? []).flatMap(patch => { const shape = patch.whole ? area.footprint : patch.geometry; return shape ? [{ id: patch.id, shape }] : [] })),
    ...(groundRead.data?.patches ?? []).map(patch => ({ id: patch.id, shape: patch.geometry }))
  ], [shown, settings.searched, areas, groundRead.data])
  const data = useDatasetCoverage(ctx, !!shown && settings.datasets, box)
  // Cells are small: they are read once the map is close enough for them to mean something.
  const close = !!map && map.getZoom() >= 10.5
  const cellRead = useRead<{ cells: { regionId: string; key: string; state: string; prioritised: boolean; geometry: Shape }[]; limited: boolean }>(ctx,
    shown && settings.processing && box && close ? '/development/v1/rockdev/detection/coverage?' + new URLSearchParams({ west, south, east, north }) : null,
    { retainWhileLoading: 'cells', acrossRefresh: true })
  const cells = useMemo(() => shown && settings.processing && close ? cellRead.data?.cells ?? [] : [], [shown, settings.processing, close, cellRead.data])
  useEffect(() => {
    if (!map) return
    // The layers stay with the map once added and are emptied when nothing is shown: taking symbol layers out of a
    // style while it is placing labels breaks the placement.
    const features = explorationFeatures(shown ? areas : [], shown ? leads : [], selected)
    const ground = collection(searched.map(patch => ({ type: 'Feature' as const, geometry: patch.shape, properties: { id: patch.id } })))
    const set = (id: string, value: object) => (map.getSource(id) as GeoJSONSource | undefined)?.setData(value as never)
    // Which search areas stand alone and which join a group changes with the zoom, so their markers are worked out
    // again as the camera moves, and handed to the map only when the outcome differs.
    const records=new Map<string,Choice>()
    if(shown){
      for(const area of areas)records.set('area:'+area.id,{kind:'area',id:area.id,name:area.name,target:area.target,busted:area.state==='BUSTED'})
      for(const {properties:p} of features.leads.features)records.set('lead:'+p.id,{kind:'lead',...p,name:p.name||''})
    }
    membersByMap.set(map,records)
    let drawn = ''
    const markers = () => {
      const made = searchAreaMarkers(shown ? areas : [], selected, map.getZoom(), mapContainerScreen(map), assignments)
      const found=leadMarkers(features.leads,map.getZoom(),mapContainerScreen(map))
      if(areas.length||leads.length)arrangeOverview(map,made,found)
      const signature = JSON.stringify([found.singles.features.map(f=>[f.properties.id,f.properties.image,f.properties.offset]),
        found.groups.features.map(f=>[f.properties.key,f.properties.image,f.properties.opensAt,f.properties.offset,f.geometry.coordinates]), made.singles.features.map(feature => [feature.properties.id, feature.properties.selected, feature.properties.image, feature.properties.offset]),
        made.groups.features.map(feature => [feature.properties.key, feature.properties.count, feature.properties.opensAt, feature.properties.offset,feature.geometry.coordinates])])
      if (signature === drawn && map.getSource(AREA_GROUPS)) return
      const icons=[...made.groups.features,...found.groups.features].map(f=>f.properties.image)
      installMarkerImages(map,new Map(icons.map(id=>[id,groupImageFactory(id)!])))
      set(LEADS,found.singles); set(LEAD_GROUPS,found.groups)
      set(AREAS, made.singles); set(AREA_GROUPS, made.groups)
      if (map.getSource(AREA_GROUPS)) drawn = signature
      probe.current?.setAttribute('data-anchor-count',String(mapSourceFeatures(map.getSource<GeoJSONSource>('rockdev-places')).length))
      probe.current?.setAttribute('data-lead-markers',String(found.singles.features.length))
      probe.current?.setAttribute('data-lead-groups',found.groups.features.map(f=>f.properties.count).join(','))
      probe.current?.setAttribute('data-search-area-markers', String(made.singles.features.length))
      probe.current?.setAttribute('data-search-area-groups', made.groups.features.map(feature => feature.properties.count).join(','))
    }
    const draw = () => {
      try {
        if (shown) addLayers(map)
        drawn = ''
        markers(); set(AREA_SHAPES, features.areaShapes); set(LEAD_SHAPES, features.leadShapes)
        set(SEARCHED, ground); set(DATA, collection(shown ? data : []))
        set(CELLS, collection(cells.map(cell => ({ type: 'Feature' as const, geometry: cell.geometry,
          properties: { id: cell.regionId + ':' + cell.key, state: cell.state, prioritised: cell.prioritised } }))))
      } catch { /* The style is between two states; the next styledata event redraws. */ }
    }
    draw()
    if (!shown) return
    // A style can announce itself in the middle of a frame. A symbol layer added there is asked for its labels
    // before the style has worked out its layout, so the layers are put back after the frame instead.
    let pending = 0
    const later = () => { if (!pending) pending = window.setTimeout(() => { pending = 0; draw() }, 0) }
    let frame = 0
    const regroup = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; try { markers() } catch { /* between two styles */ } }) }
    const placesChanged=(event:{sourceId?:string})=>{if(event.sourceId==='rockdev-places')regroup()}
    map.on('sourcedata',placesChanged)
    map.on('styledata', later); map.on('zoom', regroup); map.on('moveend', regroup); map.on('resize', regroup)
    return () => { membersByMap.delete(map); map.off('sourcedata',placesChanged); map.off('styledata', later); map.off('zoom', regroup); map.off('moveend', regroup); map.off('resize', regroup)
      window.clearTimeout(pending); cancelAnimationFrame(frame) }
  }, [map, shown, areas, leads, selected, searched, data, cells, assignments])
  // A lead opened from the list, from Library or from another lead is brought into view once.
  const brought = useRef<string | null>(null)
  const target = selected && lead ? leads.find(item => item.id === selected) : undefined
  useEffect(() => {
    if (!map || !shown || !target || brought.current === target.id) return
    brought.current = target.id
    const [lon, lat] = target.location.coordinates
    if (!map.getBounds().contains([lon, lat])) map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 14) })
  }, [map, shown, target])
  const more = wantLeads && leadRead.data?.nextCursor
  const count = (test: (item: LeadSummary) => boolean) => leads.filter(test).length
  return <>
    <span hidden ref={probe} data-search-areas={areas.length} data-search-areas-busted={areas.filter(area => area.state === 'BUSTED').length}
      data-leads-shown={leads.length} data-leads-busted={count(item => item.resolution === 'BUSTED')}
      data-boulder-leads={count(item => item.scope === 'OBJECT' && item.target === 'BOULDER')} data-cliff-leads={count(item => item.scope === 'OBJECT' && item.target === 'CLIFF')}
      data-search-terrain={count(item => item.scope === 'AREA')} data-searched-patches={searched.length} data-dataset-coverage={data.length}
      data-processing-cells={cells.length} data-processing-completed={cells.filter(cell => cell.state === 'COMPLETED').length}
      data-processing-prioritised={cells.filter(cell => cell.prioritised).length} />
    <div className="rx-map-notices">
    {shown && settings.processing && !close && <span className="rx-lead-key" role="status">{ctx.t('Zoom in to see how far analysis has come', 'Aproxime para ver o estado da análise')}</span>}
    {shown && settings.processing && close && cellRead.data?.limited && <span className="rx-lead-key" role="status">{ctx.t('Showing part of the analysis cells in view · zoom in for all',
      'A mostrar parte das células de análise na vista · aproxime para ver todas')}</span>}
    {more && <span className="rx-lead-key" role="status">{ctx.t('Top 500 leads · Zoom in for more',
      '500 melhores pistas · Aproxime para ver mais')}</span>}
    </div>
  </>
}

/** The switches, in the map's Layers panel. */
export function ExplorationControls({ ctx }: { ctx: Context }) {
  const { t, navigate } = ctx
  const settings = useExplorationSettings()
  if (!explores(ctx)) return null
  type Switched = 'searchAreas' | 'boulderLeads' | 'cliffLeads' | 'searchTerrain' | 'searched' | 'datasets' | 'processing' | 'bustedSearchAreas' | 'bustedLeads'
  const row = (key: Switched, label: string) => <div className="map-tool-toggle">
    <span>
      {key === 'searchAreas' && <ObjectIcon kind="SEARCH_AREA" context="type"/>}
      {key === 'boulderLeads' && <ObjectIcon kind="LEAD" context="type" target="BOULDER"/>}
      {key === 'cliffLeads' && <ObjectIcon kind="LEAD" context="type" target="CLIFF"/>}
      {key === 'searchTerrain' && <ObjectIcon kind="LEAD" context="type"/>}
      {' '}{label}</span><Switch size="small" aria-label={label} checked={settings[key]} onChange={value => writeExploration({ [key]: value })} />
  </div>
  const narrowed = leadFilterCount(settings)
  return <section className="legend-control-section rx-exploration" aria-label={t('Exploration', 'Exploração')} data-exploration-controls>
    <strong>{t('Exploration', 'Exploração')}</strong>
    <label className="map-tool-toggle">
      {t('Map focus','Foco do mapa')}
      <select value={settings.focus??'all'} onChange={event=>{
        const focus=event.target.value as MapFocus
        writeExploration(focus==='discovery'&&!wantsLeads(settings)
          ?{focus,searchAreas:true,boulderLeads:true,cliffLeads:true,searchTerrain:true}:{focus})
      }}>
        <option value="explore">{t('Explore','Explorar')}</option>
        <option value="discovery">{t('Discovery','Descoberta')}</option>
        <option value="all">{t('All layers','Todas as camadas')}</option>
      </select>
    </label>
    {settings.focus==='explore'?<small>{t('Places and gyms only','Apenas locais e ginásios')}</small>:<>
    {row('searchAreas', t('Search areas', 'Áreas de procura'))}
    {row('boulderLeads', t('Boulder leads', 'Pistas de bloco'))}
    {row('cliffLeads', t('Cliff leads', 'Pistas de falésia'))}
    {row('searchTerrain', t('Search terrain', 'Terreno a explorar'))}
    {row('searched', t('Searched ground', 'Terreno percorrido'))}
    {row('datasets', t('Dataset coverage', 'Cobertura de dados'))}
    {row('processing', t('Analysis coverage', 'Cobertura da análise'))}
    {row('bustedSearchAreas', t('Show busted search areas', 'Mostrar áreas de procura sem interesse'))}
    {row('bustedLeads', t('Show busted leads', 'Mostrar pistas sem interesse'))}
    </>}
    <Button size="small" onClick={() => navigate('ground', { selected: null, at: null, lead: null, draw: null })}>{t('Draw an area', 'Desenhar uma área')}</Button>
    <Button size="small" onClick={() => navigate('explore', { view: 'list', list: 'leads', selected: null })}>
      <ObjectIcon kind="LEAD" context="inline"/> {t('Lead list and filters', 'Lista e filtros de pistas')}{narrowed ? ' · ' + narrowed : ''}</Button>
  </section>
}
