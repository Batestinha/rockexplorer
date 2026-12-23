import { browsePath, matchesProblemFilter } from './visibility'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AdwaitaStatusPage, Button, LoadingIndicator, PageActionToolbar, SearchField, Segmented } from '@topomare/ui'
import { ChevronLeft, ChevronRight, LayoutGrid, List, Map as MapIcon, Plus, SearchX, SlidersHorizontal, X } from 'lucide-react'
import type { Context } from '@rock/contract'
import { placement, useRead, type Item, type PageData } from './records'
import { Filters, filters, clearFilters } from './filters'
import { Row, Name } from './entries'
import { Detail } from './detail'
import './explorer.css'

const ExplorerMap = lazy(() => import('./map'))
const limit = 36

function Results({ ctx, path, choose, reset }: {
  ctx: Context; path: string; choose: (entry: Item) => void; reset: () => void
}) {
  const { t, navigate, params } = ctx
  const result = useRead<PageData>(ctx,path)
  const data = result.data
  const [cards, setCards] = useState(false)
  const selected = params.get('selected')
  const container = useRef<HTMLDivElement>(null)
  const scroll = useRef({ path, top: 0 })
  useLayoutEffect(() => {
    if (scroll.current.path !== path) scroll.current = { path, top: 0 }
    if (container.current) container.current.scrollTop = scroll.current.top
  }, [path, data])
  const page = (offset: number) => navigate('explore',{offset: String(Math.max(0,offset)), selected: null})
  return <section className="rx-results" aria-label={t('Results','Resultados')} aria-busy={result.loading}>
    {result.loading && <LoadingIndicator label={t('Searching…','A pesquisar…')} />}
    {result.failed && <AdwaitaStatusPage title={t('Could not load places','Não foi possível carregar os locais')}
      action={<Button onClick={result.retry}>{t('Try again','Tentar novamente')}</Button>} />}
    {data && (data.items.length ? <>
      <div className="rx-meta">
        <strong role="status">{t('Results','Resultados')} · {data.total.toLocaleString(ctx.lang)}</strong>
        <Button flat icon={cards ? <List /> : <LayoutGrid />} aria-label={cards ? t('Rows','Linhas') : t('Cards','Cartões')}
          onClick={() => setCards(v => !v)} />
      </div>
      <div className="rx-scroll" ref={container} onScroll={event => { scroll.current.top = event.currentTarget.scrollTop }}>
        <ul className={cards ? 'rx-cards' : 'rx-group'}>
          {data.items.map(entry => <li key={entry.id}>
            <Row ctx={ctx} entry={entry} onChoose={() => choose(entry)} active={selected === entry.id} />
          </li>)}
        </ul>
      </div>
      {data.total > limit && <nav className="rx-pages" aria-label={t('Pagination','Paginação')}>
        <Button flat icon={<ChevronLeft />} aria-label={t('Previous page','Página anterior')}
          disabled={data.offset <= 0} onClick={() => page(data.offset - limit)} />
        <span>{data.offset + 1}–{data.offset + data.items.length} / {data.total.toLocaleString(ctx.lang)}</span>
        <Button flat icon={<ChevronRight />} aria-label={t('Next page','Página seguinte')}
          disabled={data.offset + data.items.length >= data.total} onClick={() => page(data.offset + limit)} />
      </nav>}
    </> : <AdwaitaStatusPage icon={<SearchX />} title={t('No results','Sem resultados')}
      action={<Button onClick={reset}>{t('Clear search and filters','Limpar pesquisa e filtros')}</Button>} />)}
  </section>
}

export default function Explorer(ctx: Context) {
  const { params, navigate, t, page } = ctx
  const list = params.get('view') === 'list'
  const [mounted, setMounted] = useState(!list)
  const [dialog, openDialog] = useState(false)
  const [focus, setFocus] = useState(0)
  const [compact, setCompact] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const selected = params.get('selected')
  const q = params.get('q') ?? ''
  const [draft, setDraft] = useState(q)
  const searching = params.get('search') === '1'
  const query = filters(params)
  const filtered = Array.from(query.keys()).some(key => key !== 'sort')
  const count = Object.keys(clearFilters).filter(key => query.has(key)).length
  const path = browsePath('items', new URLSearchParams({
    ...Object.fromEntries(query), mode: filtered ? 'FLAT' : 'TREE', limit: String(limit), offset: params.get('offset') || '0'
  }), ctx.access)
  const detail = useRead<Item>(ctx, selected ? '/v1/explorer/detail?' + new URLSearchParams({ id: selected }) : null)
  const empty = detail.data && !ctx.access.development && !matchesProblemFilter(detail.data)
  const item = empty ? undefined : detail.data
  const detailsPane = useRef<HTMLDivElement>(null)
  const detailsScroll = useRef(0)
  useLayoutEffect(() => { detailsScroll.current = 0 }, [selected])
  useLayoutEffect(() => {
    if (item && detailsPane.current) detailsPane.current.scrollTop = detailsScroll.current
  }, [item])
  const location = useMemo<ReturnType<typeof placement>>(() => item ? placement(item) : {}, [item])
  const hostId = location.hostId
  const host = useRead<Item>(ctx, hostId ? '/v1/explorer/detail?' + new URLSearchParams({ id: hostId }) : null)
  const pin = location.pin ?? (hostId && host.data?.view?.located !== false ? host.data : undefined)
  const active = page === 'explore'
  const choose = useCallback((entry: Item) => {
    setCompact(false)
    navigate('explore', { selected: entry.id, search: null })
  }, [navigate])
  useEffect(() => { if (!list) setMounted(true) }, [list])
  useEffect(() => { setDraft(q) }, [q])
  useEffect(() => { if (active && searching) search.current?.focus() }, [active, searching])
  useEffect(() => { if (!active) openDialog(false) }, [active])
  useEffect(() => { setCompact(false) }, [selected])
  const commit = (value: string) => {
    if (value !== q) navigate('explore', { q: value || null, offset: null, selected: null }, true)
  }
  useEffect(() => {
    if (draft === q || !active) return
    const handle = window.setTimeout(() => commit(draft), 320)
    return () => clearTimeout(handle)
  }, [draft, q, active, navigate])
  const reset = () => navigate('explore', { ...clearFilters, q:null, search:null, within:null, bounds:null, offset:null, selected:null })
  const dismissSearch = () => {
    setDraft('')
    navigate('explore', { search:null, q:null, offset:null }, true)
  }
  const browse = list || filtered
  const loading = <LoadingIndicator label={t('Loading…','A carregar…')} />
  return <div className="rx" data-mode={list ? 'list' : 'map'} data-record={!!selected} data-compact={compact && !list}>
    <div className="rx-toolbar" data-search={searching || !!draft}>
      <Segmented<'map'|'list'> size="small" aria-label={t('View','Vista')} value={list ? 'list' : 'map'}
        options={[{ value: 'map', label: t('Map','Mapa'), icon: <MapIcon /> },{ value:'list', label:t('List','Lista'), icon:<List /> }]}
        onChange={view => { setCompact(false); navigate('explore',{view},true) }} />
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
      <div className="rx-add">
        {ctx.development && ctx.access.actions.includes('rockdev.location.create') &&
          <PageActionToolbar primary={{
            id:'add-place', label:t('Add place','Adicionar local'), icon:<Plus />, run:() => navigate('add')
          }} />}
      </div>
    </div>
    {(query.has('within') || query.has('bounds')) && <div className="rx-actions rx-scopes">
      {query.has('within') && <Button size="small" icon={<X />} onClick={() => navigate('explore',{within:null,offset:null})}>{t('Within place','Neste local')}</Button>}
      {query.has('bounds') && <Button size="small" icon={<X />} onClick={() => navigate('explore',{bounds:null,offset:null})}>{t('Map area','Área do mapa')}</Button>}
    </div>}
    <div className="rx-body">
      {(mounted || !list) && <div className="rx-map-wrap" hidden={list}>
        <Suspense fallback={loading}><ExplorerMap ctx={ctx} query={query.toString()} selected={pin} active={active && !list}
          choose={choose} focus={focus} /></Suspense>
      </div>}
      {browse && <Results ctx={ctx} path={path} choose={choose} reset={reset} />}
      {selected && <section key={selected} className="rx-pane" tabIndex={-1} aria-label={t('Details','Detalhes')}>
        <div className="rx-meta">
          <strong>{item ? <Name entry={item} t={t} /> : t('Details','Detalhes')}</strong>
          {compact && !list && <Button onClick={() => setCompact(false)}>{t('Details','Detalhes')}</Button>}
          <Button flat icon={<X />} aria-label={t('Close','Fechar')} onClick={() => navigate('explore',{selected:null},true)} />
        </div>
        <div className="rx-scroll" ref={detailsPane}
          onScroll={event => { if (item) detailsScroll.current = event.currentTarget.scrollTop }}>
          {detail.loading && loading}
          {detail.failed && <AdwaitaStatusPage title={t('Record unavailable','Registo indisponível')}
            action={<Button onClick={detail.retry}>{t('Retry','Repetir')}</Button>} />}
          {empty && <AdwaitaStatusPage title={t('No problems recorded yet','Ainda sem problemas registados')} />}
          {item && <Detail ctx={ctx} item={item}
            {...(pin?.extent || pin?.geometry ? { showMap: () => {
              navigate('explore',{view:'map'},true); setFocus(n => n + 1); setCompact(true)
            } } : {})} />}
        </div>
      </section>}
    </div>
    {dialog && active && <Filters ctx={ctx} close={() => openDialog(false)} />}
  </div>
}
