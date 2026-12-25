import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AdwaitaStatusPage, Button, LoadingIndicator, Segmented } from '@topomare/ui'
import { ChevronLeft, ChevronRight, HelpCircle, LayoutGrid, List, SearchX } from 'lucide-react'
import type { Context } from '@rock/contract'
import { openingGroup, OPENING_GROUPS, type OpeningGroup } from '@topomare/rockexplorer/climbing/explorer-browse'
import { browsePath } from './visibility'
import { asksForClimbs } from './filters'
import { placeUnknownLabel, useRead, type Item, type PageData, type Translate } from './records'
import { Row } from './entries'

const groupTitle = (t: Translate, group: OpeningGroup) => group === 'GYMS' ? t('Climbing gyms','Ginásios de escalada')
  : group === 'SEARCH_AREAS' ? t('Search areas','Zonas de pesquisa') : t('Places to climb','Locais para escalar')

/** What the list asks for: the places to start from, the sectors that match, or single records. */
export function listing(params: URLSearchParams, query: URLSearchParams) {
  const opening = !Array.from(query.keys()).some(key => key !== 'sort')
  const climbs = asksForClimbs(query) && !query.has('placeUnknown')
  const sectors = climbs && params.get('show') !== 'climbs'
  // Everything to start from fits on one page, so no group is cut in two.
  const limit = opening ? 100 : 36
  const request = new URLSearchParams({ ...Object.fromEntries(query), mode: opening ? 'TREE' : 'FLAT', limit: String(limit), offset: params.get('offset') || '0' })
  if (sectors) { request.set('group','SECTOR'); request.delete('sort') }
  return { opening, climbs, sectors, limit, request }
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

export function Results({ ctx, query, choose, reset }: {
  ctx: Context; query: URLSearchParams; choose: (entry: Item) => void; reset: () => void
}) {
  const { t, navigate, params } = ctx
  const { opening, climbs, sectors, limit, request } = listing(params, query)
  const path = browsePath('items', request, ctx.access)
  const result = useRead<PageData>(ctx,path,{ acrossRefresh: true })
  const data = result.data
  const last = !!data && data.offset + data.items.length >= data.total
  // Climbs nobody has placed belong to no region. The opening list says so rather than hiding them.
  const unknown = useRead<PageData>(ctx, opening && last ? browsePath('items', new URLSearchParams({ placeUnknown:'true', limit:'1' }), ctx.access) : null)
  // A guide often leaves protection out. A filter for it would otherwise drop those routes without a word.
  const style = query.get('protectionStyle')
  const unrecorded = new URLSearchParams(query)
  unrecorded.set('protectionStyle','UNKNOWN'); unrecorded.set('limit','1'); unrecorded.set('group','SECTOR'); unrecorded.delete('sort')
  const silent = useRead<PageData>(ctx, climbs && style && style !== 'UNKNOWN' ? browsePath('items', unrecorded, ctx.access) : null)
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
      <Row ctx={ctx} entry={entry} onChoose={() => choose(entry)} active={selected === entry.id}
        note={sectors && entry.details.matches ? matching(entry.details.matches) : undefined} />
    </li>)}
  </ul>
  const total = data && (sectors ? matching(data.matches ?? 0) : t('Results','Resultados') + ' · ' + number(data.total))
  const found = !!data && (data.items.length > 0 || !!data.unplaced)
  return <section className="rx-results" aria-label={t('Results','Resultados')} aria-busy={result.loading}>
    {climbs && <div className="rx-actions rx-scopes">
      <Segmented<'sectors'|'climbs'> size="small" aria-label={t('Show matches as','Mostrar resultados por')} value={sectors ? 'sectors' : 'climbs'}
        options={[{ value:'sectors', label:t('Sectors','Setores') },{ value:'climbs', label:t('Climbs','Escaladas') }]}
        onChange={value => navigate('explore',{ show: value === 'climbs' ? 'climbs' : null, offset:null, selected:null }, true)} />
    </div>}
    {result.loading && <LoadingIndicator label={t('Searching…','A pesquisar…')} />}
    {result.failed && <AdwaitaStatusPage title={t('Could not load places','Não foi possível carregar os locais')}
      action={<Button onClick={result.retry}>{t('Try again','Tentar novamente')}</Button>} />}
    {data && (found || missing ? <>
      <div className="rx-meta">
        <strong role="status">{total}</strong>
        <Button flat icon={cards ? <List /> : <LayoutGrid />} aria-label={cards ? t('Rows','Linhas') : t('Cards','Cartões')}
          onClick={() => setCards(v => !v)} />
      </div>
      <div className="rx-scroll" ref={container} onScroll={event => { scroll.current.top = event.currentTarget.scrollTop }}>
        {!!missing && <p className="rx-hint">{number(missing)} {missing === 1 ? t('more route has no protection recorded.','outra via não tem proteção registada.')
          : t('more routes have no protection recorded.','outras vias não têm proteção registada.')}{' '}
          <button type="button" onClick={() => navigate('explore',{ protectionStyle:'UNKNOWN', offset:null, selected:null })}>{t('Show them','Mostrar')}</button></p>}
        {opening ? OPENING_GROUPS.map(group => {
          const items = data.items.filter(entry => openingGroup(entry.kind) === group)
          return items.length ? <section key={group} className="rx-opening"><h3>{groupTitle(t,group)}</h3>{rows(items)}
            {group === 'PLACES' && <Unplaced ctx={ctx} count={unknown.data?.total ?? 0}
              open={() => navigate('explore',{ placeUnknown:'true', view:'list', offset:null, selected:null })} />}</section> : null
        }) : !!data.items.length && rows(data.items)}
        {last && <Unplaced ctx={ctx} count={data.unplaced ?? 0}
          open={() => navigate('explore',{ placeUnknown:'true', offset:null, selected:null })} />}
      </div>
      {data.total > limit && <nav className="rx-pages" aria-label={t('Pagination','Paginação')}>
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
