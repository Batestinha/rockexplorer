import { browseFrame } from './cartography'
import {LocationScope} from './LocationScope'
import {levels,selectedLocations} from './location-filter'
import {landingBounds,LAST_COUNTRY_OPEN_ZOOM,SUBDIVISION_OPEN_ZOOM,type GeoTarget} from './geography'
import type { Visibility } from './geographic-index'
import { closed } from './tree'
import { extent } from './cartography'
import { matchesProblemFilter } from './visibility'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AdwaitaStatusPage, Button, LoadingIndicator, PageActionToolbar, SearchField, Segmented } from '@topomare/ui'
import { ClipboardList, Footprints, List, Map as MapIcon, PanelTopClose, PanelTopOpen, Plus, SlidersHorizontal, Waypoints, X } from 'lucide-react'
import { MapCanvasContext, type Context, type ExploreTool } from '@rock/contract'
import type { Map as LibreMap } from 'maplibre-gl'
import { useMapCanvas } from './canvas'
import { ancestors, placement, placeUnknownLabel, useRead, type Item } from './records'
import { Filters, filters, clearFilters } from './filters'
import { Name } from './entries'
import { Results } from './results'
import { LeadResults } from './leads'
import { explores } from './exploration'
import { Drawer } from './Drawer'
import { Detail } from './detail'
import { TopoNavigationScope } from './gallery'
import { ToolPanel } from './tool'
import './explorer.css'

const ExplorerMap = lazy(() => import('./map'))
/** Tools that draw on the map keep it in view; the rest may cover it on a phone. */
const canvasTools: readonly ExploreTool['page'][] = ['add', 'paths', 'area', 'lead', 'ground', 'terrain']
export default function Explorer({ tool, visible=true, ...ctx }: Context & { visible?:boolean; tool?: ExploreTool | undefined }) {
  const { params, navigate, t, page } = ctx
  const list = params.get('view') === 'list'
  const pendingBranch=useRef<GeoTarget|undefined>(undefined)
  const [reveal,setReveal]=useState<GeoTarget>()
  // A direct jump to a branch applies once. Later visits restore the user's own expansion choices.
  useEffect(()=>{if(!list)setReveal(undefined)},[list])
  const [frameArea,setFrameArea]=useState<GeoTarget>()
  const [visibility,setVisibility]=useState<Visibility>(()=>{
    try{
      const data=JSON.parse(localStorage.getItem('rockdb-map-presentation-v1')??'{}')
      return {hiddenKinds:Array.isArray(data.hiddenKinds)?data.hiddenKinds:[],hiddenStages:[]}
    }catch{return {}}
  })
  const [branches,setBranches] = useState(() => closed(''))
  const [mounted, setMounted] = useState(!list)
  const [dialog, openDialog] = useState(false)
  const [focus, setFocus] = useState(0)
  const [full, setFull] = useState(false)
  const [highlight,setHighlight]=useState<string>()
  const jump=useRef<((id:string)=>boolean) | null>(null)
  const [narrow, setNarrow] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = frame.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setNarrow((entry?.contentRect.width ?? 1000) <= 720))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const search = useRef<HTMLInputElement>(null)
  // A search area is explored in its own tool and has no catalogue record to read underneath it.
  const selected = tool?.page === 'area' ? null : params.get('selected')
  const q = params.get('q') ?? ''
  const [draft, setDraft] = useState(q)
  const searching = params.get('search') === '1'
  const query = filters(params)
  const locations=selectedLocations(query)
  const branchScope=JSON.stringify([query.toString(),selected,ctx.access.user.id,ctx.access.actions,ctx.access.development,tool?.page,visible])
  useEffect(()=>{ pendingBranch.current=undefined },[branchScope,list])
  const filtered = Array.from(query.keys()).some(key => key !== 'sort')
  const count = Object.keys(clearFilters).filter(key => query.has(key)).length
  const detail = useRead<Item>(ctx, selected ? '/v1/explorer/detail?' + new URLSearchParams({ id: selected }) : null, { acrossRefresh: true })
  const empty = detail.data && !ctx.access.development && !matchesProblemFilter(detail.data)
  const item = empty ? undefined : detail.data
  const detailsPane = useRef<HTMLDivElement>(null)
  const detailsScroll = useRef(0)
  const clampedScroll = useRef<number | undefined>(undefined)
  const [pastIntro,setPastIntro]=useState(false)
  const [showControls,setShowControls]=useState<boolean>()
  const guideOpen=narrow && (list||full) && item?.kind==='SECTOR' && visible && !tool && !searching && !dialog
  const reading=guideOpen && (showControls===undefined ? pastIntro : !showControls)
  const currentRock=reading && highlight ? item?.view?.children?.find(c=>c.id===highlight) : undefined
  useLayoutEffect(()=>{setPastIntro(false);setShowControls(undefined)},[selected])

  const scrollScope = JSON.stringify([selected,ctx.access.user.id,ctx.access.actions,ctx.access.development])
  useLayoutEffect(() => {
    detailsScroll.current = 0
    clampedScroll.current = undefined
  }, [scrollScope])
  // The pane can reopen before the inherited access check finishes. Keep the
  // requested offset separate from the temporary limit of the shorter pane.
  const toolOpen = !!tool
  const restoreDetails = useCallback((checkingAccess:boolean) => {
    const pane = detailsPane.current
    if (toolOpen || !pane || !item) return
    pane.scrollTop = detailsScroll.current
    const applied = pane.scrollTop
    const pending = (checkingAccess || detail.loading) && applied !== detailsScroll.current
    clampedScroll.current = pending ? applied : undefined
    if (!pending) detailsScroll.current = applied
  }, [toolOpen,item,detail.loading])
  const location = useMemo<ReturnType<typeof placement>>(() => item ? placement(item) : {}, [item])
  const hostId = location.hostId
  const host = useRead<Item>(ctx, hostId ? '/v1/explorer/detail?' + new URLSearchParams({ id: hostId }) : null, { acrossRefresh: true })
  // The host is a separate browse target. Never copy its position to a climb.
  const rock = host.data
  const pin = location.pin ?? (rock && rock.id === hostId && ['BOULDER','CLIFF'].includes(rock.kind) &&
    rock.lifecycle !== 'ARCHIVED' && rock.lifecycle !== 'BUSTED' && rock.view?.located !== false &&
    (ctx.access.development || matchesProblemFilter(rock)) && (rock.geometry || rock.extent) ? rock : undefined)
  const camera = pin ?? (item && browseFrame(item) ? item : undefined)
  const active = visible && page === 'explore'
  const exploringArea = tool?.page === 'area' ? params.get('selected') : null, exploringLead = tool?.page === 'lead' ? params.get('lead') : null
  const exploring = useMemo(() => exploringArea ? { kind: 'area' as const, id: exploringArea } : exploringLead ? { kind: 'lead' as const, id: exploringLead } : null, [exploringArea, exploringLead])
  const pickMarker=useCallback((id:string)=>{
    if(!jump.current?.(id))navigate('explore',{selected:id,search:null})
  },[navigate])
  const choose = useCallback((entry: Item) => {
    setFull(false)
    navigate('explore', { selected: entry.id, search: null })
  }, [navigate])
  useEffect(() => { if (!list) setMounted(true) }, [list])
  useEffect(() => { setDraft(q) }, [q])
  useEffect(() => { if (active && searching) search.current?.focus() }, [active, searching])
  useEffect(() => { if (!active) openDialog(false) }, [active])
  useLayoutEffect(() => { setFull(false); setHighlight(undefined) }, [selected])
  const commit = (value: string) => {
    if (value !== q) navigate('explore', { q: value || null, offset: null, selected: null }, true)
  }
  useEffect(() => {
    if (draft === q || !active) return
    const handle = window.setTimeout(() => commit(draft), 320)
    return () => clearTimeout(handle)
  }, [draft, q, active, navigate])
  const reset = () => navigate('explore', { ...clearFilters, q:null, search:null, within:null, bounds:null, placeUnknown:null, show:null, offset:null, selected:null })
  const dismissSearch = () => {
    setDraft('')
    navigate('explore', { search:null, q:null, offset:null }, true)
  }
  const browse = list || filtered
  // People who work in RockDev can turn the list to leads; climbers have the list of places they always had.
  const explorer = !!explores(ctx)
  const leadList = explorer && list && params.get('list') === 'leads'
  const loading = <LoadingIndicator label={t('Loading…','A carregar…')} />
  const [map, setMap] = useState<LibreMap>()
  useEffect(()=>{
    if(!map||!frameArea||list)return
    const handle=requestAnimationFrame(()=>{
      map.resize()
      const {level,label}=frameArea.area
      const openBounds=landingBounds(frameArea,box=>
        (map.cameraForBounds(box,{padding:24})?.zoom??0)>=SUBDIVISION_OPEN_ZOOM)
      const fit=map.cameraForBounds(openBounds,{padding:24,maxZoom:frameArea.frames?SUBDIVISION_OPEN_ZOOM:map.getMaxZoom()})
      const zoom=frameArea.frames?SUBDIVISION_OPEN_ZOOM:level===1?Math.max(fit?.zoom??0,SUBDIVISION_OPEN_ZOOM):Math.min(fit?.zoom??LAST_COUNTRY_OPEN_ZOOM,LAST_COUNTRY_OPEN_ZOOM)
      map.easeTo({center:fit?.center??label,zoom,bearing:0,duration:350})
      setFrameArea(undefined)
    })
    return ()=>cancelAnimationFrame(handle)
  },[map,frameArea,list])
  const [destination,setDestination]=useState<Item>()
  const [locateRevision,locateAgain]=useState(0)
  useEffect(()=>{
    if(!destination||!map||list||full)return
    const frame=requestAnimationFrame(()=>{
      map.resize()
      const point=destination.geometry
      if(point?.type==='Point')map.easeTo({center:point.coordinates,zoom:Math.max(17,map.getZoom())})
      else {
        const area=extent([destination])
        if(area)map.fitBounds(area,{padding:24,maxZoom:18})
      }
      setDestination(undefined)
    })
    return ()=>cancelAnimationFrame(frame)
  },[destination,map,list,full])
  const showMap = useCallback(() => navigate('explore', { view: 'map' }, true), [navigate])
  const drawing = useMapCanvas({ ctx, map: list ? undefined : map, available: !list && !!map, showMap: tool ? () => ctx.navigate(tool.page, { view: 'map' }, true) : showMap })
  return <div ref={frame} className="rx" data-mode={list ? 'list' : 'map'} data-record={!!selected}
    data-tool={tool?.page} data-reading={reading||undefined}>
    <div className="rx-toolbar" data-search={searching || !!draft}>
      <Segmented<'map'|'list'> size="small" aria-label={t('View','Vista')} value={list ? 'list' : 'map'}
        options={[{ value: 'map', label: t('Map','Mapa'), icon: <MapIcon /> },{ value:'list', label:t('List','Lista'), icon:<List /> }]}
        onChange={view => {
          setFull(false)
          if(view==='list'&&pendingBranch.current){
            setReveal(pendingBranch.current)
            pendingBranch.current=undefined
            navigate('explore',{view,show:'tree',list:null,selected:null,offset:null,search:null},true)
          }else navigate('explore',{view},true)
        }} />
      <SearchField ref={search} className="rx-search" value={draft} maxLength={240}
        onChange={e => setDraft(e.target.value)} onSearch={commit}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); dismissSearch() }
        }}
        suffix={<Button flat className="rx-dismiss" aria-label={t('Close search','Fechar pesquisa')}
          icon={<X />} onClick={dismissSearch} />}
        aria-label={t('Search','Pesquisar')} placeholder={t('Search places and climbs','Pesquisar locais e vias')} />
      <Button icon={<SlidersHorizontal />} title={t('Filters','Filtros')} aria-label={t('Filters','Filtros')} aria-haspopup="dialog" aria-expanded={dialog}
        variant={count ? 'tonal' : 'text'} onClick={() => openDialog(true)}>
        <span className="rx-word">{t('Filters','Filtros')}</span>{count || null}
      </Button>
      <div className="rx-add" data-tools={ctx.development || undefined}>
        {/* What Fieldwork used to hold is reached from here: recent and unfinished work, approach trails, map contributions. */}
        {ctx.development && <PageActionToolbar overflowLabel={t('More tools','Mais ferramentas')}
          primary={ctx.access.actions.includes('rockdev.location.create') ? {
            id:'add-place', label:t('Add place','Adicionar local'), icon:<Plus />, run:() => navigate('add',{selected:null})
          } : undefined}
          menu={[
            { key:'my-work', label:t('My work','O meu trabalho'), icon:<ClipboardList />, onClick:() => navigate('mywork') },
            { key:'paths', label:t('Approach trails','Trilhos de acesso'), icon:<Footprints />, onClick:() => navigate('paths') },
            { key:'osm', label:t('Map contributions','Contribuições para o mapa'), icon:<Waypoints />, onClick:() => navigate('osm') }
          ]} />}
      </div>
    </div>
    {explorer && list && <div className="rx-actions rx-scopes">
      <Segmented<'places'|'leads'> size="small" aria-label={t('List','Lista')} value={leadList ? 'leads' : 'places'}
        options={[{ value:'places', label:t('Browse','Explorar') },{ value:'leads', label:t('Leads','Pistas') }]}
        onChange={value => navigate('explore',{ list: value === 'leads' ? 'leads' : null, offset:null, selected:null }, true)} />
    </div>}
    {(locations.size>0 || query.has('within') || query.has('bounds') || query.has('placeUnknown')) && <div className="rx-actions rx-scopes">
      {locations.size>0 && <Button size="small" icon={<X />} onClick={()=>navigate('explore',{
        ...Object.fromEntries(levels.map(key=>[key,null])),offset:null,selected:null
      })}>{t('Locations','Locais')} · {locations.size}</Button>}
      {query.has('within') && <Button size="small" icon={<X />} onClick={() => navigate('explore',{within:null,offset:null})}>{t('Within place','Neste local')}</Button>}
      {query.has('bounds') && <Button size="small" icon={<X />} onClick={() => navigate('explore',{bounds:null,offset:null})}>{t('Map area','Área do mapa')}</Button>}
      {query.has('placeUnknown') && <Button size="small" icon={<X />} onClick={() => navigate('explore',{placeUnknown:null,offset:null})}>{placeUnknownLabel(t)}</Button>}
    </div>}
    <div className="rx-body">
      <LocationScope ctx={ctx} query={query}>
      {(mounted || !list) && <div className="rx-map-wrap" hidden={list}>
        <Suspense fallback={loading}><ExplorerMap ctx={ctx} query={query.toString()} selected={camera} active={active && !list}
          choose={pickMarker} highlight={highlight} locateRevision={locateRevision} focus={focus} onMap={setMap} pointConsumer={drawing.consume}
          onVisibility={setVisibility} browseArea={target=>{
            if(!target.listOnly){pendingBranch.current=target;return}
            setFull(false)
            setReveal(target)
            navigate('explore',{view:'list',show:'tree',list:null,selected:null,offset:null,search:null},true)
          }} exploring={exploring} /></Suspense>
        {drawing.overlay}
      </div>}
      {leadList ? <LeadResults ctx={ctx} /> : browse && <Results ctx={ctx} query={query} choose={choose} reset={reset} branches={branches} setBranches={setBranches}
        visibility={visibility} nav={{reveal,clearReveal:()=>setReveal(undefined),selectedPath:item?[...ancestors(item).map(a=>a.id),item.id]:[],locateArea:target=>{
          setFrameArea(target)
          setFull(false)
          navigate('explore',{view:'map',selected:null,search:null})
        }}}
        locate={row => {
          navigate('explore',{view:'map',selected:row.id,search:null})
          setFull(false); setFocus(n => n+1)
        }} />}
      </LocationScope>
      {tool && <MapCanvasContext.Provider value={drawing.canvas}>
        <ToolPanel ctx={ctx} tool={tool} compact={narrow} canvas={canvasTools.includes(tool.page)} />
      </MapCanvasContext.Provider>}
      <TopoNavigationScope selected={selected} scope={JSON.stringify([ctx.access.user.id,ctx.access.actions,ctx.access.development])}>
      {selected && <Drawer key={selected} hidden={!!tool} mobile={narrow&&!list} resizable={!narrow&&!list} full={full} setFull={setFull} t={t}
        title={<>{item ? <Name entry={item} t={t} /> : t('Details','Detalhes')}
          {currentRock?.name && <span className="rx-reading-rock"> · {currentRock.name}</span>}</>}
        actions={<>
          {guideOpen && <Button flat icon={reading?<PanelTopOpen/>:<PanelTopClose/>}
            aria-label={reading?t('Show navigation','Mostrar navegação'):t('Hide navigation','Ocultar navegação')}
            onClick={()=>setShowControls(reading)} />}
          <Button flat icon={<X />} aria-label={t('Close','Fechar')} onClick={() => navigate('explore',{selected:null},true)} />
        </>}>
        <div className="rx-scroll" ref={detailsPane}
          onScroll={event => {
            // A scroll event can arrive after a tool has hidden the pane; its offset then reads zero and must not be kept.
            const pane=event.currentTarget
            if (!item || pane.closest('[hidden]'))return
            // Ignore the browser's own clamp. A reader scrolling elsewhere wins.
            if (pane.scrollTop===clampedScroll.current)return
            clampedScroll.current=undefined
            detailsScroll.current=pane.scrollTop
            if(item.kind==='SECTOR' && narrow){
              if(pane.scrollTop<=1){
                setPastIntro(false)
                setShowControls(undefined)
              }else if(pane.scrollTop>96 && pane.scrollHeight-pane.clientHeight>200)setPastIntro(true)
            }
          }}>
          {detail.loading && !detail.data && loading}
          {detail.failed && <AdwaitaStatusPage title={t('Record unavailable','Registo indisponível')}
            action={<Button onClick={detail.retry}>{t('Retry','Repetir')}</Button>} />}
          {empty && <AdwaitaStatusPage title={t('No problems recorded yet','Ainda sem problemas registados')} />}
          {item && <Detail ctx={ctx} item={item} restoreScroll={restoreDetails} guide={{jump,highlight:setHighlight,locate:rock=>{
            const target=placement(rock).pin
            if(!target)return
            setFull(false)
            if(list)navigate('explore',{view:'map'},true)
            locateAgain(n=>n+1)
            setDestination(target)
          }}}
            {...(camera && (camera.extent || camera.geometry || browseFrame(camera)) ? { showMap: () => {
              navigate('explore',{view:'map'},true); setFocus(n => n + 1); setFull(false)
            } } : {})} />}
        </div>
      </Drawer>}
      </TopoNavigationScope>
    </div>
    {dialog && active && <Filters ctx={ctx} close={() => openDialog(false)} />}
  </div>
}
