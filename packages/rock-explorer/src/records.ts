import type {NoticeCitation} from '@topomare/rockexplorer/climbing/notice-citation'
import { segmentLine } from './cartography'
import { useEffect, useRef, useState } from 'react'
import type { Context } from '@rock/contract'
import { isMachinePlace, placeNotKnown, type ChildFacts, type RouteContext } from '@topomare/rockexplorer/climbing/explorer-browse'

export type Translate = Context['t']
export interface WalkJunction {
  assessment: string
  segment?: { id: string; revision: number; vertex: number; shared: boolean; current: boolean; name?: string }
}
export type Point = [number, number]
export type Shape =
  | { type: 'Point'; coordinates: Point }
  | { type: 'LineString'; coordinates: Point[] }
  | { type: 'Polygon'; coordinates: Point[][] }
  | { type: 'MultiPolygon'; coordinates: Point[][][] }

interface Verification {
  unverified: Array<{ field: string; key?: string; note?: string }>
}
export interface Entry {
  id: string
  kind: string
  name: string
  grade?: string | null
  routeContext?: RouteContext
  roped?: Facts['roped']
  verification?: Verification
  printedLabel?: string
  located?: boolean
  /** Development stage or discovery outcome, when the catalog publishes it. */
  lifecycle?: string
}
export interface Media {
  id: string
  kind: 'TOPO' | 'PHOTO' | 'SOURCE_MAP' | 'GUIDE_DRAWING'
  sha256: string | null
  status: string
  attribution: string
  revisionId?: string | null
  provider?: string
  assetId?: string
  documentaryPhoto?: unknown
  imageView?: { id?:string; role: 'ORIGINAL' | 'CLEANED' | 'PROCESSED'; originalSha256: string; processing: string }
  preparation?: { originalSha256: string; outputSha256: string; outcome: string; owner: string; recipe: string; verificationId: string; schemaVersion: number }
  source?: { sourceId?: string; sourceDocumentId?: string; crop?: number[] | null
    page?: number; purpose?: 'OVERVIEW'|'ACCESS_DRAWING'|'HISTORICAL'
    web?: {gallery:number;entry:number;variant:'original'|'image'}
    joinedPages?: number[]; printedPage?: number; role?: string; mapId?: string; order?: number }
  publication?: {
    imageSha256: string
    viewId?: string
    originalSha256?: string
    preparationEvidenceId?: string | null
    photoSha256?: string
    revisionId: string
    expectedClimbIds?: string[]
    routes: Array<{ climbId: string; number: number; color: string; labelDrawn?: boolean; inkPixels?: number; start?: [number, number] }>
  }
  presentation?: { routes: Array<{ problemId: string; name?: string; label?: string; grade?: string }> }
}
export interface Observation {
  mandatory?:boolean; reason?:string; validFrom?:string; validUntil?:string
  recurrence?:{start:string;end:string}
  capacity?:{maximum:number;unit:'CLIMBERS_PER_PLACE'|'CLIMBERS_PER_SECTOR'|'PEOPLE_PER_GROUP'|'VEHICLES'}
  kind?:string; id?:string; sourceId?:string; evidenceIds?:string[]
  types?: string[]; position?: string
  text: string
  observedAt?: string
  sourceDate?: string
}
export type OriginalFrame = {raster:string;title:string}
export type GuidePlacement=PointOnPhoto & {point?:number;via?:PointOnPhoto[]}
export type GuideLine={climbId:string; label:string; originalSha256?:string; points:PointOnPhoto[];members?:string[];gaps?:number[];placement?:GuidePlacement}
type PointOnPhoto={x:number;y:number}
export type ArtworkPurpose='ROUTE_DIAGRAM'|'OVERVIEW'|'ACCESS_DRAWING'|'HISTORICAL'
export type SegmentFrame={
  version:string; source:string; origin:string; assetId:string; size:Point; routes:string[]
  sources:Array<{sha256:string;gallery:number;entry:number;variant:'image'|'original'}>
  stance:PointOnPhoto & {id:string}
  segments:Array<{id:string;side:'ENTRY'|'EXIT';optional:boolean;mark:string;uncertainty:string|null
    bindings:Array<{id:string;routeId:string;name:string}>
    readings:Array<{source:string;mark:string|null;grade:string|null;uncertainty:string|null}>
    points:PointOnPhoto[];placement:GuidePlacement}>
  connections:Array<{entry:string;exit:string;uncertainty:string|null}>
}
export interface MapPresentation {
  recordId:string; revision:number; mapId:string; finding:string
  references:Array<{id:string;assetId:string;revision:number;hash:string;source:NonNullable<Media['source']>}>
  display:{preferredFigure:string|null;folios:Array<{pageId:string;printedPage:number}>
    rendition:{assetId:string;hash:string;pageId:string;crop:number[]}|null}
}
type Facts = {
  mapPresentations?: MapPresentation[]
  facilityReferences?: Array<{id:string;kind:string;name:string;guide:string;
    history:{text:string;guide?:string};visiting:{status:'UNKNOWN';text:string}}>
  segmentFrames?:SegmentFrame[]
  artworkPurposes?: Array<{mapId:string;id:string;hash:string;purpose:ArtworkPurpose}>
  arrivalEvidence?: boolean
  administrativeScopes?: import('@topomare/rockexplorer/climbing/explorer-administration').AdministrativeScope[]
  administrative?: { version:1; status:'ASSIGNED'|'MIXED'|'UNKNOWN'; recordId:string; revision:number;
    members:Array<{country:string;region:string|null}>; citation:string; sourceId:string; original:string; request:string; assessment:string }
  openingBounds?: [Point, Point]
  uploadedPhotos?: Array<{id:string;sha256:string}>
  originalPhotoTopos?: Array<{documentId:string;photoId:string;revisionId:string;photoSha256:string;imageSha256:string}>
  guideLayers?: Array<{direct?:boolean;selection?:{holderId:string;sheetId:string;basis:string;members:Array<{id:string;pinned:number;head:number}>;ordered?:boolean};imageSha256:string;revisionId:string;photoSha256:string;lines:GuideLine[];frames?:Array<{clean:string;original:string;size:Point;lines:GuideLine[]}>;reviewed?:{box:number[];imageSize:number[];legacy:string;order:string[];placements?:Record<string,GuidePlacement>}[];cropSources?:Record<string,string>}>
  ownerTraces?: Array<{contract:'rockexplorer.trace.v2';version:string;origin:string;original:string;clean:string;size:Point;memberIds?:string[];lines:GuideLine[];equivalents?:Array<{photo:string;asset:string;background:string;render:string;revision:string}|{photo:string;asset:string;origin:string}>}>
  guidePanels?: Array<{imageSha256:string;box:number[];imageSize:number[];links:{id:string;number:number}[];duplicates?:string[]}>
  routeContext?: RouteContext
  disciplineMix?: unknown
  documentaryPhotos?: Array<{id:string;sha256:string;documentaryPhoto:unknown}>
  originals?: Array<{book:string;page:number;title:string;raster?:string;section?:string;panels?:string[];duplicates?:string[];frames?:Record<string,OriginalFrame>}>
  gradeDerived?: boolean
  gradeConversion?: { source: { system: string; value: string }; status: 'NATIVE'|'CONVERTED'|'UNRESOLVED' }
  gradeValue?: string
  gradeSystem?: string
  grade?: string
  verification?: Verification
  unverifiedName?: boolean
  routeHistory?: {status:'DESTROYED'|'HISTORICAL';reason:string;guide:string}
  historicalRoutes?: {id:string;name:string}[]
  obsolete?: unknown
  approximate?: boolean
  certainty?: 'PRECISE'|'APPROXIMATE'|'ESTIMATED'|'VERY_UNCERTAIN'|'UNKNOWN'
  veryRough?: boolean
  sketch?: boolean
  mediaOrder?: string[]
  guideVisuals?: Array<{ sha: string; inputs: string[] } & (
    { kind: 'spread'; maps: string[]; pages: number[] } |
    { kind: 'panel'; original: string; index: number; duplicates?: string[]
      links: {id: string; number: number; x: number; y: number}[] }
  )>
  horizontalUncertaintyMetres?: number
  lengthMetres?: number
  pitchCount?: number
  pitchSequenceComplete?: boolean
  distanceMetres?: number
  endsShortMetres?: number
  preferred?: boolean
  sectorName?: string
  parkingName?: string
  parkingStartBlocked?: boolean
  matches?: number
  childFacts?: Record<string, ChildFacts>
  accessPlaces?: Array<{ id: string; kind: string; name: string }>
  journey?: {
    reviewed: boolean
    scope: 'PARTIAL' | 'UNKNOWN' | 'COMPLETE'
    start: 'GAP' | 'UNKNOWN' | 'PARKING' | 'TRAILHEAD' | 'NETWORK_JUNCTION'
    end: 'GAP' | 'UNKNOWN' | 'DESTINATION' | 'NETWORK_JUNCTION'
    startJunction?: WalkJunction
    endJunction?: WalkJunction
    status: 'WITHHELD' | 'OPEN' | 'CLOSED' | 'UNKNOWN'
    blocked: boolean
    navigation: boolean
  }
  noticeCitations?: NoticeCitation[]
  accessNotices?: Array<{ citation?: NoticeCitation; placeId: string; placeName: string; placeKind?: string; text: string; unverified?: boolean; rule?: Observation; guide?: string }>
  connectorRanges?: unknown[]
  protectionStyle?: string
  nameKnown?: boolean
  climb?: { routeId?: string; locationHint?: { description?: string; evidenceIds?: string[]; inheritedFrom?: {id:string;kind:string} }; rockId?: string; sectorId?:string; drawings?: Array<{ photoSha256: string; points: Array<{ x: number; y: number }> }> }
  cliff?: { heightMetres?: number; aspectDegrees?: number; notes?: string }
  roped?: {
    protectionStyle?: string
    lengthMetres?: number
    boltCount?: number
    quickdrawCount?: number
    ropeLengthMetres?: number
    gearNotes?: string
    firstAscent?: string
    seriousness?: string
    obligatoryGrade?: { value: string; system: string }
    aidGrade?: string
    equipmentObservations?: Array<{ observedAt: string; note: string }>
  }
  variantBase?: Entry
  routeVariants?: Entry[]
  printedLabel?: string
  route?: {
    variantOfId?: string | null
    variantStatus?: 'PROJECT' | 'UNKNOWN' | 'ESTABLISHED'
    pitchIds: string[]
    statedPitchCount?: number | null
    pitchSequenceComplete?: boolean
    startDirections: string
    descents: Array<{ name: string; steps: Array<{ kind: string; directions: string; lengthMetres?: number }> }>
  }
  information?: Partial<Record<'accessRules' | 'equipment' | 'history' | 'descents' | 'classifications' | 'gradeReadings' | 'disciplines' | 'gradeApplications', Observation[]>>
  characteristics?: Array<{ key: string; value: {
    heightMetres?: number; stars?: number; outOf?: number; distanceMetres?: number; printed?: string
    rockTypeIds?: string[]; observations?: Observation[]
  } }>
  facility?: {
    address: string; openingHours: string; website?: string; status: string; access: string; accessNotes: string
    boards: string[]; bouldering: boolean; lead: boolean; topRope: boolean; autoBelay: boolean
  }
}
export interface Item extends Entry {
  revision?: number
  savedClimbNotes?: Array<{ id: string; name: string; description: string }>
  description: string
  source: string
  parentId: string | null
  path?: Entry[]
  details: Facts
  geometry: Shape | null
  extent: Shape | null
  hasChildren?: boolean
  hasProblems?: boolean
  media: Media[]
  provenance?: { sources?: Array<{sourceId:string;guide?:string;title?:string}>; documents?: Array<{ title: string; url?: string; edition?: string }> }
  view?: {
    record?: { id?: string; kind?: string; revision?: number; stage?: string; line?: Shape | null
      information?: Facts['information']; sources?:Array<{sourceId:string;subjectId?:string;guide?:string;title?:string}>; visibility?:string; review?:string; printedLabel?: string; spatial?: { precision?: string; point?: Shape; footprint?: Shape } }
    children: Entry[]
    media?: Array<{ id: string; revision?: number; sha256?: string; problemIds?: string[]; documentaryPhoto?: unknown
      assetId?: string; kind?: string; status?: string; source?: Media['source']
      versionId?: string | null }>
    access: Entry[]
    ancestors: Entry[]
    located?: boolean
    counts: { climbs: number; problems: number; routes: number; pitches: number }
    walks?: Record<string, { coordinates?: Point[]; legs: Array<{ instruction: string; metres: number; basis?: string }> }>
    credits: Array<{ label: string; url?: string }>
  }
}
export interface PageData { revision?:string; items: Item[]; total: number; offset: number; limit: number; unlocated: number; matches?: number; unplaced?: number }

export const kinds = {
  REGION: ['Climbing region','Região de escalada'], AREA: ['Area','Zona'], SECTOR: ['Sector','Setor'],
  PLACE: ['Place','Local'], BOULDER: ['Boulder','Bloco'], PROBLEM: ['Problem','Problema'],
  CLIFF: ['Cliff','Falésia'], ROUTE: ['Route','Via'], PITCH: ['Pitch','Largo'],
  CLIMBING_FACILITY: ['Climbing gym','Ginásio de escalada'], APPROACH: ['Approach','Aproximação'],
  PATH_SEGMENT: ['Path segment','Troço de caminho'],
  PARKING: ['Parking','Estacionamento'], SEARCH_AREA: ['Search area','Zona de pesquisa']
} as const
const labels: Record<string, readonly [string, string]> = {
  ...kinds, SPORT: ['Sport','Desportiva'], TRAD: ['Trad','Tradicional'], MIXED: ['Mixed','Mista'],
  DWS: ['Deep-water solo','Psicobloc'], UNKNOWN: ['Unknown','Desconhecido'], ROPED: ['Roped','Com corda'], BOULDERING: ['Bouldering','Boulder'],
  KILTER: ['Kilter Board','Kilter Board'], TENSION: ['Tension Board','Tension Board'],
  TENSION_2: ['Tension Board 2','Tension Board 2'], MOON: ['MoonBoard','MoonBoard'],
  QUANTUM: ['Quantum Board','Quantum Board'], SPRAY: ['Spray wall','Spray wall'], OTHER: ['Other board','Outro painel'],
  PUBLIC: ['Public','Público'], BOOKING: ['Booking required','Com reserva'],
  MEMBERSHIP: ['Membership required','Sócios'], PRIVATE: ['Private','Privado'],
  BOTH: ['Both','Ambas'], BOARDS: ['Training boards','Painéis de treino'],
  OPEN: ['Open','Aberto'], TEMPORARILY_CLOSED: ['Temporarily closed','Temporariamente fechado'],
  CLOSED: ['Closed','Fechado'], PLANNED: ['Planned','Planeado'],
  LANDING: ['Landing','Receção'], HIGHBALL: ['Highball','Bloco alto'], TIDE_DEPENDENT: ['Tide dependent','Depende da maré'],
  QUALITY: ['Quality','Qualidade'], ROCK_TYPE: ['Rock type','Tipo de rocha'], TRAVERSE: ['Traverse','Travessia'],
  SIT_START: ['Sit start','Início sentado'], APPROACH_DISTANCE: ['Distance','Distância'],
  APPROACH_SAFETY: ['Approach safety','Segurança da aproximação'], APPROACH_STEEPNESS: ['Slope','Declive'],
  WALL_ANGLE: ['Wall angle','Inclinação'], DRYING_TIME: ['Drying time','Tempo de secagem'],
  RAPPEL: ['Rappel','Rapel'], WALK: ['Walk','A pé'], LEFT: ['Turn left','Virar à esquerda'],
  RIGHT: ['Turn right','Virar à direita'], FOLLOW: ['Continue','Continuar'],
  ESTIMATED: ['Estimated section','Troço estimado'], UNVERIFIED: ['Unverified section','Troço por confirmar'],
  TOPO: ['Published topo','Croqui publicado'], PHOTO: ['Photo','Fotografia'],
  SOURCE_MAP: ['Guide map','Mapa do guia'], GUIDE_DRAWING: ['Guide illustration','Ilustração do guia'],
  NAME: ['Name','Nome'], GRADE: ['Grade','Grau'], UPDATED: ['Recently updated','Atualização recente'],
  ROCKDEV: ['Rockdev','Rockdev'], ROCKEXPLORER: ['Rockexplorer','Rockexplorer'],
  CLIMBING_INGEST: ['Imported sources','Fontes importadas']
}
export function label(t: Translate, key: string) {
  const pair = Object.hasOwn(labels, key) && labels[key]
  return pair ? t(...pair) : key.replaceAll('_', ' ').toLowerCase()
}
export function grade(item: Item) {
  if(item.details.routeContext?.noUnconditionalGrade)return
  const { gradeSystem, gradeValue, grade } = item.details
  const value = gradeValue || grade
  return value && gradeSystem && !['UNSPECIFIED','Font'].includes(gradeSystem) ? gradeSystem + ' ' + value : value
}
export const isClimb = (kind: string) => ['PROBLEM','ROUTE','PITCH'].includes(kind)
/** Machine-made places are never shown as where something is. */
export const ancestors = (item: Item) => (item.view?.ancestors ?? item.path ?? []).filter(entry => entry.id !== item.id && !isMachinePlace(entry))
export const placeUnknown = (item: Item) => placeNotKnown({ ...item, path: item.view?.ancestors ?? item.path ?? [] })
export const placeUnknownLabel = (t: Translate) => t('Place not known yet','Local ainda desconhecido')
export function marked(entry: Entry, field: string, key?: string) {
  const facts = 'details' in entry ? (entry as Item).details : undefined
  return (field === 'name' && facts?.unverifiedName) || (entry.verification ?? facts?.verification)?.unverified
    .some(mark => (mark.field === field || (field === 'name' && mark.field === 'printedLabel')) && (!key || key === mark.key))
}

export function lineAccuracy(item: Item, t: Translate) {
  const {certainty, horizontalUncertaintyMetres: metres, veryRough, sketch} = item.details
  const accuracy = certainty === 'UNKNOWN' ? t('Line accuracy unknown','Precisão da linha desconhecida')
    : veryRough || certainty === 'VERY_UNCERTAIN' ? t('Very uncertain line','Linha muito incerta')
    : sketch || certainty === 'ESTIMATED' ? t('Estimated line','Linha estimada')
    : certainty === 'PRECISE' ? t('Precise line','Linha precisa')
    : certainty === 'APPROXIMATE' || item.details.approximate ? t('Approximate line','Linha aproximada')
    : t('Line accuracy unknown','Precisão da linha desconhecida')
  return metres != null && Number.isFinite(metres) && metres >= 0
    ? accuracy + ' · ' + t('Horizontal uncertainty','Incerteza horizontal') + ' ' + metres + ' m' : accuracy
}

// A sector is never a substitute for an unlocated climb. Respect the owner's placement
// verdict and only fall back to a recorded, verified rock when a climb has no direct point.
export function placement(item: Item): { hostId?: string; pin?: Item } {
  if (item.kind === 'PATH_SEGMENT') return segmentLine(item) ? { pin: { ...item, extent: null } } : {}
  // A walk is placed by its drawn path; it has no point of its own.
  if (item.kind === 'APPROACH') return item.geometry ? { pin: item } : {}
  const spatial = item.view?.record?.spatial
  const geometry = item.geometry ?? (spatial?.precision !== 'UNKNOWN' ? spatial?.point : null) ?? null
  const extent = item.extent ?? spatial?.footprint ?? null
  if (item.view?.located === false) return {}
  if (geometry || extent) return { pin: { ...item, geometry, extent } }
  if (isClimb(item.kind) && !marked(item,'climb','rockId')) {
    const chain = ancestors(item).reverse()
    if (chain[0]?.id !== item.parentId) return {}
    for (const part of chain) {
      if (['CLIFF','BOULDER'].includes(part.kind)) {
        const rockId = item.details.climb?.rockId
        if (rockId && rockId !== part.id) return {}
        return { hostId: part.id }
      }
      if (!isClimb(part.kind)) break
    }
  }
  return {}
}
export function unlocated(item: Item) {
  if (item.kind === 'PATH_SEGMENT') return !segmentLine(item)
  if (item.kind === 'APPROACH') return !item.geometry
  if (item.view?.located !== undefined) return !item.view.located
  if (['REGION','AREA','SECTOR','SEARCH_AREA'].includes(item.kind)) return false
  const { hostId, pin } = placement(item)
  return !hostId && !pin
}

// Bind each response to the full request. A cancelled or slow read can never replace a newer selection.
export interface ReadOptions<T,R=T> {
  /** Optional multi-page reader. All requests share the same cancellation signal. */
  load?: (path:string, read:(url:string)=>Promise<R>)=>Promise<T>
  /** A presentation scope within which a previous result may stay on screen while the next one loads. */
  retainWhileLoading?: string
  /**
   * Keep the previous result of the same request on screen while a refresh (a saved edit, a reconnect) reloads it, and keep
   * its identity when the reload returns the same content. A tool beside the map must not blank the map or the record.
   */
  acrossRefresh?: boolean
}
export function useRead<T,R=T>(ctx: Context, path: string | null, options?: ReadOptions<T,R>) {
  const [stamp, setStamp] = useState(0)
  const [result, setResult] = useState<{ key: string; scope: string; identity: string; path: string; data?: T; text?: string; failed?: boolean }>()
  // The host keeps Explorer mounted while an editor, logbook or offline view is
  // open. Invalidate in-flight reads as well as already displayed records.
  useEffect(() => {
    const refresh = () => setStamp(current => current + 1)
    window.addEventListener('rockdb:records-changed', refresh)
    return () => window.removeEventListener('rockdb:records-changed', refresh)
  }, [])
  const request = useRef(ctx.request)
  useEffect(() => { request.current = ctx.request }, [ctx.request])
  // Only an explicit presentation scope may reuse a previous result. A refresh
  // or a grant change invalidates both the data and any pending request.
  const identity = JSON.stringify([ctx.access.user.id, ctx.access.actions, ctx.access.development, options?.retainWhileLoading])
  const scope = JSON.stringify([identity, stamp])
  const key = JSON.stringify([scope, path])
  const keep = options?.acrossRefresh === true
  useEffect(() => {
    if (!path || ctx.page !== 'explore' || result?.key === key) return
    const controller = new AbortController()
    const read=(url:string)=>request.current<R>(url,{signal:controller.signal})
    const response=options?.load ? options.load(path,read) : request.current<T>(path,{signal:controller.signal})
    response.then(
      data => {
        if (controller.signal.aborted) return
        const text = keep ? JSON.stringify(data) : undefined
        setResult(old => ({ key, scope, identity, path, text,
          data: keep && old && old.path === path && old.identity === identity && old.text === text && old.data !== undefined ? old.data : data }))
      },
      () => { if (!controller.signal.aborted) setResult({ key, scope, identity, path, failed: true }) }
    )
    return () => controller.abort()
  }, [path, key, scope, identity, keep, ctx.page, result?.key, options?.load])
  const current = result?.key === key ? result : undefined
  const loading = Boolean(path && !current)
  const stale = loading && result && !result.failed && (
    (options?.retainWhileLoading !== undefined && result.scope === scope) ||
    (keep && result.identity === identity && (result.path === path || options?.retainWhileLoading !== undefined)))
  const pendingData = stale ? result.data : undefined
  return { data: current ? current.data : pendingData, loading, failed: current?.failed, retry: () => setStamp(n => n + 1) }
}
