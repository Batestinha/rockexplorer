import { hitAreaPaths, useAreaPaths, useSelectedPath } from './selected-path'
import { observeBoundaries } from './rendered-boundaries'
import {useBrowsePage,useLocationScope} from './LocationScope'
import {GeographicPins,useGeographicMap} from './geographic-map'
import {useSearchAreas,type Visibility} from './geographic-index'
import {readRoots,type GeoTarget} from './geography'
import {ObjectIcon} from '@topomare/rockexplorer/ObjectIcon'
import { useMapLocation } from '@topomare/rockexplorer/map/use-map-location'
import { useDisplayPositions } from './DisplayPositions'
import { referenceTrace } from '@topomare/rockexplorer/map/walk-display'
import { isObsolete } from '@topomare/rockexplorer/map/obsolete-presentation'
import { traceCaption } from './walk-key'
import { clearGapRings } from './gap-frame'
import { WaitingPlaces } from './WaitingPlaces'
import { browsePath } from './visibility'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AdwaitaStatusPage, Alert, Button, DialogPanel, LoadingIndicator } from '@topomare/ui'
import {flagSvg} from '@topomare/rockexplorer/map/pictograms'
import {artworkUrl} from '@topomare/rockexplorer/map/place-artwork'
import { Compass, Copy, Focus, List, MapPinOff, Search, X } from 'lucide-react'
import { Marker, type Map as LibreMap, type StyleSpecification } from 'maplibre-gl'
import type { Context } from '@rock/contract'
import { ExplorerPanelHost, ExplorerProvider, discoveryLegendGroups } from '@topomare/rockexplorer'
import { ExplorerMap as CatalogMap, filterMapItems, mapText, readAppearance, missingAncestorIds, withMatchedAncestors, type ExplorerItemV1, type MapManifest } from '@rock/map'
import { label, useRead, type Item, type PageData } from './records'
import { LayerDialog, type LayerSelection } from './layers'
import { leadTitle } from './leads'
import { type Choice, explores, writeExploration, useExplorationSettings, ExplorationControls, ExplorationLayers, explorationHit, openSearchAreaGroup } from './exploration'
import { pathResults, available, overlayChoices, cameraScope, openingCamera, extent, extendMapStyle, tileChoices, type Manifest } from './cartography'

const flagUrl=artworkUrl(flagSvg)

interface MapProps {
  ctx: Context
  browseArea:(target:GeoTarget)=>void
  onVisibility:(value:Visibility)=>void
  query: string
  selected: Item | undefined
  active: boolean
  choose: (id: string) => void
  highlight?: string
  locateRevision:number
  focus: number
  /** The live map, for the drawing canvas. */
  onMap?: (map: LibreMap | undefined) => void
  /** Takes map clicks while a tool draws on the map. */
  pointConsumer?: ((point: [number, number], detail: { point: { x: number; y: number } }) => boolean) | undefined
  /** The search area or lead whose tool is open, drawn as selected. */
  exploring?: { kind: 'area' | 'lead'; id: string } | null | undefined
}

function bounds(map: LibreMap) {
  const box = map.getBounds()
  const west = Math.max(-180, box.getWest()), east = Math.min(180, box.getEast())
  return [west, box.getSouth(), east, box.getNorth()].map(n => n.toFixed(7)).join(',')
}
function fit(map: LibreMap, items: Item[]) {
  const area = extent(items)
  if (area) map.fitBounds(area, { padding: Math.min(46, map.getContainer().clientHeight / 4), maxZoom: 16, duration: 0 })
}
const empty: Item[] = []

function fitSelection(map: LibreMap, item: Item) {
  const gaps = item.kind === 'APPROACH' && referenceTrace(item.details.journey)
  if (!gaps || !(gaps.start || gaps.end)) return fit(map, [item])
  // The key and detail drawer can change the canvas in the selection commit.
  map.resize()
  fit(map, [item])
  const bounds = extent([item])
  if (bounds) clearGapRings(map, bounds)
}

export default function ExplorerMap({ ctx, browseArea, onVisibility, query, selected, active, choose, highlight, locateRevision, focus, onMap, pointConsumer, exploring = null }: MapProps) {
  const { t, navigate } = ctx
  const settings=useExplorationSettings()
  const locations=useLocationScope()
  const discoveryOnly=!locations&&explores(ctx)&&settings.focus==='discovery'&&!selected
  const manifest = useRead<Manifest & MapManifest>(ctx, '/v2/explorer/maps', { acrossRefresh: true })
  const sources = useMemo(() => manifest.data ? tileChoices(manifest.data) : [], [manifest.data])
  const options = useMemo(() => manifest.data ? overlayChoices(manifest.data) : [], [manifest.data])
  const [layers, setLayers] = useState<LayerSelection>({ base: '', terrain: '', relief: false, overlays: [] })
  const tile = sources.find(s => s.id === layers.base) ?? sources[0]
  const overlays = useMemo(() => options.filter(s => s.kind === 'dem'
    ? s.id === layers.terrain : layers.overlays.includes(s.id)), [options, layers])
  const relief = layers.relief && overlays.some(s => s.kind === 'dem')
  const [picker, setPicker] = useState(false)
  const [map, setMap] = useState<LibreMap>()
  // The renderer disposes its style when Explore is hidden. Wait for the next
  // onReady before letting the marker and terrain layers use a map again.
  useEffect(() => {
    if (!map) return
    const clear = () => setMap(current => current === map ? undefined : current)
    if (!active) { clear(); return }
    const removed = map.on('remove', clear)
    return () => removed.unsubscribe()
  }, [active, map])
  useEffect(() => { onMap?.(map); return () => onMap?.(undefined) }, [map, onMap])
  const [appearance, setAppearance] = useState(readAppearance)
  const [inspection, setInspection] = useState(false)
  const [dismissal, dismiss] = useState(0)
  const [moved, setMoved] = useState(false)
  const scope = manifest.data ? cameraScope(ctx.access.user.id, manifest.data) : ''
  const [visibleArea, setVisibleArea] = useState<{ scope: string; box: string }>()
  const viewport = visibleArea?.scope === scope ? visibleArea.box : ''
  const camera = openingCamera(manifest.data?.geography?.initialCamera, undefined)
  const catalog = useMemo(() => {
    const data = manifest.data
    if (!data || !tile) return null
    const sources = available(data).filter(source =>
      tile.kind !== 'vector' || source.role !== 'VECTOR_BASEMAP' || source.outdoorContract || source.id === tile.id)
    return { ...data, sources } as MapManifest
  }, [manifest.data, tile])
  const trackedLocation=useMapLocation(active && !!catalog,ctx.access.user.id,true)
  useEffect(()=>trackedLocation.stopFollowing(),[locateRevision,trackedLocation.stopFollowing])
  const augmentStyle = useCallback((base: StyleSpecification) =>
    extendMapStyle(base, tile, overlays, relief, location.origin), [tile, overlays, relief])
  const search = new URLSearchParams(query)
  const global = Array.from(search.keys()).some(key => key !== 'sort')
  if (!global && viewport) search.set('bounds', viewport)
  search.set('limit', '5000')
  search.set('mode', 'FLAT')
  // A camera move changes the bounds, not the catalog. Keep the last complete
  // page so pins and outlines can reproject together until its replacement arrives.
  const path = active && tile && (viewport || global) ? browsePath('map', search, ctx.access) : null
  const locationRows=locations?.data?.known
  const places = useBrowsePage(ctx, path, {
    retainWhileLoading: JSON.stringify([scope, manifest.data?.revision, query]), acrossRefresh: true
  })
  const items = places.data?.items ?? empty
  // A filtered climb may have no point of its own. Include only its ancestors
  // from the unfiltered catalog, so the original rock and sector stay visible.
  // A geometry-only search can omit the entire match. Keep the authorized
  // physical host of the selected climb in the map layer even in that case.
  const selectedId=ctx.params.get('selected')
  useEffect(() => {
    if (active && map && catalog && manifest.data && !('offlinePack' in manifest.data))
      return observeBoundaries(map, selected?.id === selectedId ? selected : undefined)
  }, [active, map, catalog, manifest.data, selected, selectedId])
  const matches = useMemo(() => {
    if (!global || !selectedId || !selected || selected.id===selectedId ||
        !['BOULDER','CLIFF'].includes(selected.kind)) return items as ExplorerItemV1[]
    return [...items.filter(row=>row.id!==selected.id),selected] as ExplorerItemV1[]
  }, [items,global,selectedId,selected])
  const boundedContext=global||Boolean(manifest.data?.offlinePack)
  const needsContext = useMemo(() => boundedContext && missingAncestorIds(matches).size > 0, [boundedContext, matches])
  const context = useRead<PageData>(ctx, active && !locationRows && needsContext
    ? browsePath('map', new URLSearchParams({mode:'FLAT', limit:'5000', offset:'0'}), ctx.access) : null,{load:readRoots,acrossRefresh:true})
  const markers = useMemo(() => {
    const ancestors=locationRows?[...locationRows.values()]:context.data?.items
    return needsContext&&ancestors ? withMatchedAncestors(matches,ancestors as ExplorerItemV1[]) : matches
  },[matches,context.data,locationRows,needsContext])
  const areaRead=useSearchAreas(ctx,active&&(!locations&&settings.focus!=='explore'||exploring?.kind==='area'))
  const {overview,pins,unavailable,filtered}=useGeographicMap(ctx,map,active,query,appearance,areaRead)
  // The discovery layer owns the details and tap action for shared search areas.
  const visibleMarkers=useMemo(()=>{
    // Selection may highlight one located record. The rest of the map still follows the camera.
    if(overview)return selected && selected.id===selectedId && !exploring && (selected.geometry||selected.extent)
      ? [selected as ExplorerItemV1] : empty as ExplorerItemV1[]
    if(discoveryOnly)return empty as ExplorerItemV1[]
    if(!areaRead.areas.length)return markers
    const searchIds=new Set(areaRead.areas.map(area=>area.id))
    return markers.filter(row=>row.kind!=='SEARCH_AREA'||!searchIds.has(row.id))
  },[markers,overview,discoveryOnly,areaRead.areas,selected,selectedId,exploring])
  const [choices,setChoices]=useState<Choice[]>([])
  const display=useDisplayPositions({
    items:visibleMarkers,choose:setChoices,ctx,map:map??null,selectedId:selected?.id,
    scope:scope+JSON.stringify([ctx.access.actions,ctx.access.development]),
    active:Boolean(active && catalog && !overview && !discoveryOnly && !global && !manifest.data?.offlinePack),
    hiddenKinds:appearance.hiddenKinds,hiddenStages:appearance.hiddenStages
  })
  // A border is what a group's members cover, so it needs all of them, not the ones in view: the whole catalogue when
  // connected, the whole saved guide when not. Until that has arrived no border is drawn.
  const packed = useRead<PageData>(ctx, active && manifest.data?.offlinePack
    ? browsePath('map', new URLSearchParams({mode:'FLAT', limit:'5000', offset:'0'}), ctx.access) : null,{load:readRoots,acrossRefresh:true})
  const groupMembers = (manifest.data?.offlinePack ? packed.data?.items : display.members) as ExplorerItemV1[] | undefined
  // The selected walk can be absent from a viewport or saved page. Its
  // authorized detail replaces a stale summary, subject to the same map filters.
  const reviewed = selected?.kind === 'APPROACH' && selected.id === selectedId &&
    !isObsolete(selected.details.obsolete) && selected.details.journey?.reviewed === true ? selected : undefined
  const line = reviewed?.geometry?.type === 'LineString' && reviewed.geometry.coordinates.length >= 2 &&
    appearance.access && filterMapItems([reviewed as ExplorerItemV1], appearance).length ? reviewed : undefined
  const trace = line && referenceTrace(line.details.journey) ? line : undefined
  // Marker summaries lack the full access chain. Keep the line and click
  // target, leaving advice and preference to the checked record detail.
  const mapItems = useMemo(() => {
    const rows = reviewed ? display.items.filter(row => row.id !== reviewed.id) : display.items
    return (line ? [...rows, line as ExplorerItemV1] : rows).map(item =>
      item.kind === 'PARKING' || item.kind === 'APPROACH'
        ? { ...item, description: '', details: { ...item.details, preferred: false } } : item)
  }, [display.items, reviewed, line])
  // Fit only the matches or their matched context, never the whole catalogue.
  const frameItems=useMemo(()=>extent(matches as Item[])?matches as Item[]:markers as Item[],[matches,markers])
  const fitted = useRef('')
  useEffect(() => {
    if (!active || !map) return
    const move = (event: {originalEvent?: unknown}) => { if (event.originalEvent) setMoved(true) }
    map.on('moveend', move)
    return () => { map.off('moveend', move) }
  }, [active, map])
  useEffect(() => {
    if (!map || !active || !places.data || selected || fitted.current === query) return
    fitted.current = query
    if (global && !ctx.params.has('bounds') && frameItems.length) fit(map, frameItems)
  }, [active, map, places.data, query, selected, frameItems, global, ctx.params])
  // The shared map frames places. A walk is a line without a place of its own, so frame its path here.
  const includeSegments=pathResults(search)
  const evidence=useMemo(()=>visibleMarkers.filter(row=>
    row.kind==='PATH_SEGMENT' && (includeSegments || row.details.arrivalEvidence===true) && row.id!==selectedId &&
    row.lifecycle!=='ARCHIVED' && row.lifecycle!=='BUSTED' && appearance.access && !appearance.hiddenKinds?.includes(row.kind) &&
    !appearance.hiddenStages?.includes(row.lifecycle && row.lifecycle!=='SCOUTED'?row.lifecycle:'DEVELOPMENT_STARTED')
  ) as Item[],[visibleMarkers,selectedId,appearance,includeSegments])
  useAreaPaths(active ? map : undefined, evidence)
  useSelectedPath(active ? map : undefined, selected)
  const walk = selected?.kind === 'APPROACH' || (selected?.kind === 'PATH_SEGMENT' && selected.geometry?.type === 'LineString')
    ? selected : undefined
  useEffect(() => { if (map && active && walk) fitSelection(map, walk) }, [map, active, walk?.id, focus])
  useEffect(() => {
    if (!map || !active) return
    if (!relief) {
      if (map.getTerrain()) map.setTerrain(null)
      return
    }
    // A published DEM may return 204. Build a mesh only after decoding a real tile.
    const ready = map.on('sourcedata', event => {
      if (event.sourceId !== 'overlay-' + layers.terrain || !event.tile?.dem || event.tile.dem.dim < 2) return
      ready.unsubscribe()
      if (map.getSource('elevation')) {
        map.setTerrain({source:'elevation',exaggeration:1})
        map.easeTo({pitch:45})
      }
    })
    return () => {
      ready.unsubscribe()
      if (map.getTerrain()) map.setTerrain(null)
    }
  }, [map, active, relief, layers.terrain, augmentStyle])
  const showList = () => navigate('explore', { view: 'list', selected: null })
  useEffect(()=>setChoices([]),[scope,active,pointConsumer])
  const openChoice=useCallback((hit:Choice)=>{
    setChoices([])
    if(hit.kind==='place')choose(hit.id)
    else if(hit.kind==='area')navigate('area',{selected:hit.id,draw:null,at:null,lead:null,search:null})
    else navigate('lead',{lead:hit.id,selected:null,at:null,draw:null,search:null,reported:null})
  },[navigate,choose])
  const consume = useCallback((point: [number, number], detail: { point: { x: number; y: number } }) => {
    if(pointConsumer)return pointConsumer(point,detail)
    const hit=map&&explorationHit(map,detail.point)
    const paths=map?hitAreaPaths(map,detail.point,evidence):[]
    if(paths.length){
      const choices=[...paths,...(hit?.choices??[])]
      if(choices.length===1)openChoice(choices[0]!)
      else setChoices(choices)
      return true
    }
    if(!hit)return false
    if(hit.group&&openSearchAreaGroup(map,hit.group))return true
    if(hit.choices.length===1)openChoice(hit.choices[0]!)
    else setChoices(hit.choices)
    return true
  },[pointConsumer,map,openChoice,evidence])
  const mayCreate = ctx.development && ctx.access.actions.includes('rockdev.location.create')
  // An empty map location is a selection too: its actions open tools at that point.
  const contextActions = useCallback((coordinate: [number, number]) => {
    if (!ctx.development) return []
    const at = coordinate.map(n => n.toFixed(7)).join(',')
    return [
      ...(mayCreate ? [{ label: t('Add place here','Adicionar local aqui'), run: () => navigate('add', { at, selected: null }) }] : []),
      ...(mayCreate ? [{ label: t('Report lead here','Comunicar pista aqui'), run: () => navigate('lead', { at, lead: null, selected: null, reported: null }) }] : []),
      ...(ctx.access.development ? [{ label: t('Draw an area here','Desenhar uma área aqui'), run: () => navigate('ground', { at, lead: null, selected: null, draw: null }) }] : []),
      ...(ctx.access.development ? [{ label: t('Terrain here','Terreno aqui'), run: () => navigate('terrain', { at, u: null, lead: null, selected: null, draw: null }) }] : []),
      // A mark is nothing but a position kept in view and in the link: something to come back to, or to send someone.
      { label: t('Mark location','Marcar localização'), run: () => navigate('explore', { mark: at }, true) }
    ]
  }, [ctx.development, ctx.access.development, mayCreate, navigate, t])
  const markParam = ctx.development ? ctx.params.get('mark') : null
  const mark = useMemo(() => {
    const pair = markParam?.split(',').map(Number)
    return pair?.length === 2 && pair.every(Number.isFinite) && Math.abs(pair[0]!) <= 180 && Math.abs(pair[1]!) <= 90 ? pair as [number, number] : null
  }, [markParam])
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!map || !mark) return
    const element = document.createElement('div')
    element.className = 'rx-mark-pin'
    element.setAttribute('role', 'img')
    element.setAttribute('aria-label', t('Marked location','Localização marcada'))
    element.style.backgroundImage = 'url(' + flagUrl + ')'
    const marker = new Marker({subpixelPositioning:true, element, anchor: 'bottom', offset: [9, 2] }).setLngLat(mark).addTo(map)
    setCopied(false)
    return () => { marker.remove() }
  }, [map, mark, t])
  if (manifest.failed || (manifest.data && !tile)) {
    return <AdwaitaStatusPage icon={<MapPinOff />} title={t('Map unavailable','Mapa indisponível')}
      action={<div className="rx-actions">
        <Button onClick={manifest.retry}>{t('Try again','Tentar novamente')}</Button>
        <Button variant="primary" icon={<List />} onClick={showList}>{t('Show list','Ver lista')}</Button>
      </div>} />
  }
  const msg = places.failed ? t('Places unavailable','Locais indisponíveis')
    : places.data && places.data.total > items.length ? t('Only the first results are mapped','Só os primeiros resultados estão no mapa')
    : global && places.data && !extent(frameItems) ? t('No mapped results','Sem resultados no mapa') : null
  const caption = catalog && tile && trace?.details.journey && traceCaption(t, trace.details.journey, trace)
  // These labels can appear after the initial fit or during a gesture. Keep
  // them with the trace key instead of moving the camera as markers arrive.
  const placeKeys = <>
    {display.key}
    {display.pending&&!display.failed&&!msg&&<span className="rx-inventory" role="status">{t('Loading places…','A carregar locais…')}</span>}
    <WaitingPlaces ctx={ctx} map={map??null} active={Boolean(active && catalog && !locations)} />
  </>
  return <><section className="rx-map rockexplorer-workspace" aria-label={t('Map','Mapa')}>
    {choices.length>0&&<DialogPanel open unmountOnClose title={t('Choose an object','Escolha um objeto')} onDismiss={()=>setChoices([])}>
      <div className="rx-group" data-map-place-chooser={choices.every(hit=>hit.kind==='place')||undefined}>
      {choices.map(hit=><button type="button" className="rx-row" key={hit.kind+':'+hit.id}
        data-place-id={hit.kind==='place'?hit.id:undefined} onClick={()=>openChoice(hit)}>
        <ObjectIcon kind={hit.kind==='place'?hit.target:hit.kind==='lead'?'LEAD':'SEARCH_AREA'} target={hit.target}
          areaType={hit.areaType} artwork={hit.artwork} mix={hit.mix} lang={ctx.lang} busted={hit.busted}/>
        <span className="rx-entry">{hit.name||(hit.kind!=='lead'?t('Unnamed','Sem nome'):leadTitle({label:null,scope:hit.areaType?'AREA':'OBJECT',target:hit.target==='CLIFF'?'CLIFF':'BOULDER',areaType:hit.areaType??null},t))}
          <small>{hit.kind==='lead'?t('Lead','Pista'):hit.kind==='area'?t('Search area','Área de procura'):label(t,hit.target)}{!hit.name && ' · '+hit.id.slice(-6)}</small>
        </span>
      </button>)}</div>
    </DialogPanel>}
    {!caption && placeKeys}
    {display.failed&&!msg&&<Alert className="rx-map-status" tone="info" title={t('Some places could not be loaded','Não foi possível carregar alguns locais')}
      action={<Button flat onClick={display.retry}>{t('Retry','Repetir')}</Button>} />}
    {catalog && tile ? <ExplorerProvider kitControls locale={ctx.lang} t={mapText}>
      <CatalogMap key={scope} trackedLocation={trackedLocation} discoveryLegend={explores(ctx)?discoveryLegendGroups(
          settings.focus==='explore'?undefined:{settings,write:writeExploration}
        ):undefined} active={active} accessActive={['PARKING','APPROACH'].includes(selected?.kind ?? '')} manifest={catalog} offline={Boolean(manifest.data?.offlinePack)}
        items={mapItems} groupMembers={groupMembers} unifiedGeography selected={(selected ?? null) as ExplorerItemV1 | null}
        selectionRevision={focus} onSelect={choose} previewId={highlight}
        appearance={appearance} onAppearance={next => {
          setAppearance(next)
          onVisibility(next)
          try { localStorage.setItem('rockdb-map-presentation-v1', JSON.stringify(next)) } catch { /* session only */ }
        }}
        initialCamera={{lng:camera.center[0],lat:camera.center[1],zoom:camera.zoom}}
        onReady={setMap} onCamera={()=>{}} onInspectOpen={setInspection} closeInspectionRevision={dismissal}
        onBounds={box => {
          const next = box.map(n => n.toFixed(7)).join(',')
          setVisibleArea(old => old?.scope === scope && old.box === next ? old : {scope,box:next})
        }}
        augmentStyle={augmentStyle} relief={relief} contextActions={contextActions} pointConsumer={consume}
        toolbarExtension={<>
          <Button icon={<Focus size={18}/>} aria-label={t('Fit results','Enquadrar resultados')}
            disabled={!map || !extent(selected ? [selected] : frameItems)} onClick={() => map && (selected ? fitSelection(map, selected) : fit(map, frameItems))} />
          {relief && <Button icon={<Compass size={18}/>} aria-label={t('Reset orientation','Repor orientação')}
            onClick={() => map?.jumpTo({ pitch: 45, bearing: 0 })} />}
        </>}
        layerExtension={<>
          <ExplorationControls ctx={ctx} />
          {(sources.length > 1 || options.length > 0) &&
            <Button aria-haspopup="dialog" onClick={()=>setPicker(true)}>{t('More map sources','Mais fontes do mapa')}</Button>}
        </>}
      />
      {map&&<GeographicPins location={trackedLocation.source} filtered={filtered} map={map} pins={pins} ctx={ctx} browse={browseArea}/>}
      {unavailable&&<span className="rx-lead-key" role="status">{t('Geographic totals unavailable','Totais geográficos indisponíveis')}</span>}
      <ExplorationLayers ctx={ctx} searchAreas={areaRead.areas} overview={overview} map={map} active={active&&(!locations||!!exploring)} box={viewport} selected={exploring?.id ?? null} lead={exploring?.kind === 'lead'} />
      <ExplorerPanelHost open={inspection} onClose={()=>dismiss(n=>n+1)} />
    </ExplorerProvider> : <LoadingIndicator label={t('Loading map…','A carregar o mapa…')} />}
    {mark && <div className="rx-mark" data-mark={markParam} role="group" aria-label={t('Marked location','Localização marcada')}>
      <ObjectIcon kind="MARK" context="inline"/>
      <output>{mark[1].toFixed(5)}, {mark[0].toFixed(5)}</output>
      <Button flat size="small" icon={<Focus size={16}/>} aria-label={t('Show the mark','Mostrar a marca')} onClick={() => map?.easeTo({ center: mark, zoom: Math.max(map.getZoom(), 15) })} />
      <Button flat size="small" icon={<Copy size={16}/>} aria-label={t('Copy coordinates','Copiar coordenadas')} onClick={() => {
        void navigator.clipboard?.writeText(mark[1].toFixed(6) + ', ' + mark[0].toFixed(6)).then(() => setCopied(true), () => setCopied(false))
      }} />
      {copied && <small role="status">{t('Copied','Copiado')}</small>}
      {mayCreate && <Button flat size="small" onClick={() => navigate('add', { at: markParam, selected: null })}>{t('Add place','Adicionar local')}</Button>}
      {mayCreate && <Button flat size="small" onClick={() => navigate('lead', { at: markParam, lead: null, selected: null, reported: null })}>{t('Report lead','Comunicar pista')}</Button>}
      <Button flat size="small" icon={<X size={16}/>} aria-label={t('Remove the mark','Remover a marca')} onClick={() => navigate('explore', { mark: null }, true)} />
    </div>}
    {moved && map && <Button className="rx-area" pill icon={<Search />} onClick={() => {
      navigate('explore', { bounds: bounds(map), offset: null, selected: null })
      setMoved(false)
    }}>{t('Search here','Pesquisar aqui')}</Button>}
    {msg && <Alert className="rx-map-status" tone="info" title={msg}
      action={<Button flat onClick={places.failed ? places.retry : showList}>
        {places.failed ? t('Retry','Repetir') : t('List','Lista')}</Button>} />}
    {active && picker && tile && <LayerDialog t={t} bases={sources} options={options}
      value={{ base: tile.id, terrain: overlays.find(s => s.kind === 'dem')?.id ?? '', relief,
        overlays: overlays.filter(s => s.kind !== 'dem').map(s => s.id) }}
      close={() => setPicker(false)} apply={next => {
        setPicker(false)
        if (next.base !== tile.id || next.terrain !== layers.terrain || next.relief !== relief ||
            next.overlays.length !== layers.overlays.length || next.overlays.some(id => !layers.overlays.includes(id))) {
          setLayers(next)
        }
      }} />}
  </section>
  {caption && <>
    <div className="rx-walk-key" role="status">{caption}</div>
    <div className="rx-walk-notices">{placeKeys}</div>
  </>}
  </>
}
