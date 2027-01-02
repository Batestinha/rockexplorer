import { usePitchDirectory, matchingPitch } from './use-pitch-directory'
import {useBrowsePage,readUnrecorded,useLocationScope} from './LocationScope'
import {levels} from './location-filter'
import {useExplorationSettings} from './exploration'
import {useGeographicIndex,useSearchAreas,type Visibility} from './geographic-index'
import { geographicTotal, readRoots } from './geography'
import { GeographicTree, TreeRows, closed, type Branches, type GeoNavigation } from './tree'
import { facets } from '@topomare/rockexplorer/climbing/explorer-filters'
import { facetLabel, facetTitle } from './facets'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AdwaitaStatusPage, Button, LoadingIndicator, Segmented } from '@topomare/ui'
import { ChevronLeft, ChevronRight, ChevronsDownUp, X, HelpCircle, LayoutGrid, List, SearchX } from 'lucide-react'
import type { Context } from '@rock/contract'
import { browsePath } from './visibility'
import { asksForClimbs } from './filters'
import { placeUnknownLabel, useRead, type Item, type PageData, type Translate } from './records'
import { Row } from './entries'

/** What the list asks for: the places to start from, the sectors that match, or single records. */
export function listing(params: URLSearchParams, query: URLSearchParams) {
  const opening = !Array.from(query.keys()).some(key => key !== 'sort')
  const climbs = asksForClimbs(query) && !query.has('placeUnknown')
  const show = params.get('show')
  const sectors = climbs && show === 'sectors'
  const tree = !query.has('placeUnknown') && !sectors && (show === 'tree' ||
    (show !== 'climbs' && query.get('kind') !== 'PATH_SEGMENT' && (!query.has('q') || climbs) && !query.has('sort')))

  const geographic = tree && !query.has('within')
  const limit = geographic ? 200 : opening ? 100 : 36
  const request = new URLSearchParams({ ...Object.fromEntries(query), mode: tree ? 'TREE' : 'FLAT', limit: String(limit), offset: geographic ? '0' : params.get('offset') || '0' })
  if (tree) { request.set('outline','true'); request.delete('sort') }
  if (sectors) { request.set('group','SECTOR'); request.delete('sort') }
  return { tree, geographic, opening, climbs, sectors, limit, request }
}

function Unplaced({ ctx, count, open }: { ctx: Context; count: number; open: () => void }) {
  if (!count) return null
  const { t } = ctx
  return <ul className="rx-group"><li><button type="button" className="rx-row" onClick={open}>
    <span className="rx-icon" aria-hidden><HelpCircle /></span>
    <span className="rx-entry"><strong>{placeUnknownLabel(t)}</strong>
      <small>{count.toLocaleString(ctx.lang)} {count === 1 ? t('climb','escalada') : t('climbs','escaladas')}</small></span>
    <ChevronRight className="rx-next" aria-hidden size={16} />
  </button></li></ul>
}

export function Results({ ctx, query, choose, reset, branches, setBranches, locate, nav, visibility }: {
  nav:GeoNavigation;visibility:Visibility
  branches:Branches; setBranches:(value:Branches)=>void; locate:(entry:Item)=>void
  ctx: Context; query: URLSearchParams; choose: (entry: Item) => void; reset: () => void
}) {
  const { t, navigate, params } = ctx
  const { tree, geographic, opening, climbs, sectors, limit, request } = listing(params, query)
  const path = browsePath('items', request, ctx.access)
  const result = useBrowsePage(ctx,path,{ acrossRefresh: true, load:geographic ? readRoots : undefined })
  const locations=useLocationScope()
  const data = result.data
  const pitches=usePitchDirectory(ctx,tree?[]:data?.items??[])
  const geographicQuery=query.toString()
  const settings=useExplorationSettings()
  const areas=useSearchAreas(ctx,geographic&&settings.focus!=='explore'&&[...query.keys()].every(k=>k==='bounds'||k==='sort'))
  const index=useGeographicIndex(ctx,geographic?data:undefined,geographicQuery,visibility,areas)
  const totalRoots=index.groups&&geographicTotal(index.groups)
  const last = !!data && data.offset + data.items.length >= data.total
  // Climbs nobody has placed belong to no region. The opening list says so rather than hiding them.
  const unknown = useRead<PageData>(ctx, tree && opening && last && data?.unplaced == null ? browsePath('items', new URLSearchParams({ placeUnknown:'true', limit:'1' }), ctx.access) : null)
  // A guide often leaves protection out. A filter for it would otherwise drop those routes without a word.
  const style = query.get('protectionStyle')
  const unrecorded = new URLSearchParams(query)
  unrecorded.set('protectionStyle','UNKNOWN'); unrecorded.set('limit','1'); unrecorded.set('group','SECTOR'); unrecorded.delete('sort')
  const silent = useRead<PageData>(ctx, climbs && style && style !== 'UNKNOWN' ? browsePath('items', unrecorded, ctx.access) : null,
    {load:levels.some(key=>query.has(key))?readUnrecorded:undefined})
  const missing = silent.data?.matches ?? 0
  const [cards, setCards] = useState(false)
  const selected = params.get('selected')
  const container = useRef<HTMLDivElement>(null)
  const scroll = useRef({ path, top: 0 })
  useLayoutEffect(() => {
    if (scroll.current.path !== path) scroll.current = { path, top: 0 }
    if (container.current) container.current.scrollTop = scroll.current.top
  }, [path, data])
  const page = (offset: number) => navigate('explore',{offset: String(Math.max(0,offset)), selected: null})
  const number = (n: number) => n.toLocaleString(ctx.lang)
  const matching = (n: number) => number(n) + ' ' + (n === 1 ? t('matching climb','escalada corresponde') : t('matching climbs','escaladas correspondem'))
  const rows = (items: Item[]): ReactNode => <ul className={cards ? 'rx-cards' : 'rx-group'}>
    {items.map(entry => <li key={entry.id}>
      <Row ctx={ctx} entry={entry} pitch={matchingPitch(entry,pitches.data)} onChoose={() => choose(entry)} active={selected === entry.id}
        note={sectors && entry.details.matches ? matching(entry.details.matches) : undefined} />
    </li>)}
  </ul>
  const scope = JSON.stringify([path,ctx.access.user.id,ctx.access.development,ctx.access.actions])
  const small = !!data && data.total <= 3
  const state = branches.scope === scope ? branches : closed(scope, climbs && small && (data.matches ?? Infinity) <= 3,small)
  const props = {ctx,choose,locate,filtered:!opening && (climbs || !query.has('within')),request,state,setState:setBranches}
  const total = data && (sectors || tree && climbs ? matching(data.matches ?? 0) :
    t('Results','Resultados') + ' · ' + number(tree && !opening && !query.has('within') && !query.has('bounds') ? data.matches ?? data.total : totalRoots??data.total))
  const low = query.get('minimumGrade'), high = query.get('maximumGrade')
  const found = !!data && (geographic ? !index.groups||index.pending||index.partial||!!totalRoots||index.showPlaces&&!!data.unplaced :
    data.items.length > 0 || !!data.unplaced)
  return <section className="rx-results" aria-label={t('Results','Resultados')} aria-busy={result.loading||pitches.loading}>
    {!query.has('placeUnknown') && <div className="rx-actions rx-scopes rx-modes">
      <Segmented<'tree'|'sectors'|'climbs'> size="small" aria-label={t('Show matches as','Mostrar resultados por')}
        value={tree ? 'tree' : sectors ? 'sectors' : 'climbs'}
        options={[{value:'tree',label:t('Hierarchy','Hierarquia')},
          ...(climbs ? [{ value:'sectors' as const, label:t('Sectors','Setores') }] : []),
          { value:'climbs', label:climbs ? t('Climbs','Escaladas') : t('Flat list','Lista simples') }]}
        onChange={show => navigate('explore',{show,offset:null,selected:null}, true)} />
    </div>}
    {(low || high || facets.some(key => query.has(key))) && <div className="rx-actions rx-scopes rx-chips">
      {(low || high) && <Button size="small" icon={<X />}
        onClick={() => navigate('explore',{minimumGrade:null,maximumGrade:null,offset:null,selected:null})}>
        {t('Grade','Grau')} · {low && high ? low === high ? low : low+'–'+high : low ? '≥ '+low : '≤ '+high}
      </Button>}
      {facets.map(key => query.has(key) && <Button key={key} size="small" icon={<X />}
        onClick={() => navigate('explore',{[key]:null,offset:null,selected:null})}>
        {facetTitle(t,key)} · {query.get(key)!.split(',').map(value=>facetLabel(t,key,value)).join(', ')}
      </Button>)}
    </div>}
    {result.loading && <LoadingIndicator label={t('Searching…','A pesquisar…')} />}
    {locations?.data?.incomplete&&<p className="rx-hint" role="status">{t('Some boundaries are unavailable. Location results may be incomplete.','Alguns limites estão indisponíveis. Os resultados por localização podem estar incompletos.')}</p>}
    {result.failed && <AdwaitaStatusPage title={t('Could not load places','Não foi possível carregar os locais')}
      action={<Button onClick={result.retry}>{t('Try again','Tentar novamente')}</Button>} />}
    {data && (found || missing ? <>
      <div className="rx-meta">
        <strong role="status">{total}</strong>
        {tree ? <Button flat icon={<ChevronsDownUp />} aria-label={t('Collapse all','Recolher tudo')}
          onClick={() => setBranches(closed(scope))} /> : <Button flat icon={cards ? <List /> : <LayoutGrid />} aria-label={cards ? t('Rows','Linhas') : t('Cards','Cartões')}
          onClick={() => setCards(v => !v)} />}
      </div>
      <div className="rx-scroll" ref={container} onScroll={event => { scroll.current.top = event.currentTarget.scrollTop }}>
        {!!missing && <p className="rx-hint">{number(missing)} {missing === 1 ? t('more route has no protection recorded.','outra via não tem proteção registada.')
          : t('more routes have no protection recorded.','outras vias não têm proteção registada.')}{' '}
          <button type="button" onClick={() => navigate('explore',{ protectionStyle:'UNKNOWN', offset:null, selected:null })}>{t('Show them','Mostrar')}</button></p>}
        {(geographic ? <GeographicTree key={scope} {...props} index={index} nav={nav} /> :
          tree ? <TreeRows key={scope} {...props} items={data.items} /> : rows(data.items))}
        {last && index.showPlaces && <Unplaced ctx={ctx} count={data.unplaced ?? unknown.data?.total ?? 0}
          open={() => navigate('explore',{ placeUnknown:'true', offset:null, selected:null })} />}
      </div>
      {!geographic && data.total > limit && <nav className="rx-pages" aria-label={t('Pagination','Paginação')}>
        <Button flat icon={<ChevronLeft />} aria-label={t('Previous page','Página anterior')}
          disabled={data.offset <= 0} onClick={() => page(data.offset - limit)} />
        <span>{data.offset + 1}–{data.offset + data.items.length} / {number(data.total)}</span>
        <Button flat icon={<ChevronRight />} aria-label={t('Next page','Página seguinte')}
          disabled={last} onClick={() => page(data.offset + limit)} />
      </nav>}
    </> : <AdwaitaStatusPage icon={<SearchX />} title={t('No results','Sem resultados')}
      action={<Button onClick={reset}>{t('Clear search and filters','Limpar pesquisa e filtros')}</Button>} />)}
  </section>
}
