import { useEffect, useState } from 'react'
import { Button, LoadingIndicator } from '@topomare/ui'
import { ChevronRight, Globe2, Map as MapIcon, MapPinOff, MapPinned } from 'lucide-react'
import type { Context } from '@rock/contract'
import { Row, entryName } from './entries'
import { useRead, placement, type Item, type PageData } from './records'
import { resolveAdministrativeAreas, locateAdministrativeAreas, ADMINISTRATIVE_ATTRIBUTION, type AdministrativeAssignment } from '@topomare/rockexplorer/map/administrative-areas'
import { openingGroup, OPENING_GROUPS, type OpeningGroup } from '@topomare/rockexplorer/climbing/explorer-browse'
import { guideRegions } from './guide-regions'
import { countryFlag, groupPlaces, type AreaBranch } from './geography'
import { browsePath } from './visibility'

export type Branches = { scope: string; openCountries:boolean; geography: Map<string,boolean>; expanded: Map<string,boolean>; automatic: boolean }
export const closed = (scope:string,automatic=false,openCountries=automatic):Branches => ({scope,openCountries,geography:new Map(),expanded:new Map(),automatic})
interface Props {
  ctx:Context
  choose:(row:Item)=>void
  locate:(row:Item)=>void
  request:URLSearchParams
  state:Branches
  setState:(next:Branches)=>void
  filtered:boolean
}

function countLabel({ctx,filtered}:Props, count:number) {
  const {t} = ctx
  return count.toLocaleString(ctx.lang) + ' ' + (filtered ?
    count === 1 ? t('match','resultado') : t('matches','resultados') :
    count === 1 ? t('climb','escalada') : t('climbs','escaladas'))
}

function useGeography(page:PageData, language:string) {
  const [result,setResult] = useState<{page:PageData;language:string;locations:Map<string,AdministrativeAssignment>;failed?:boolean}>()
  useEffect(() => {
    const points = new Map(page.items.flatMap(row => row.geometry?.type==='Point' ?
      [[row.id,row.geometry.coordinates] as const] : []))
    const guides = guideRegions(page.items)
    let active = true
    const lookup = async () => {
      const [located,assigned] = await Promise.all([
        points.size ? locateAdministrativeAreas(points,language) : [],
        guides.size ? resolveAdministrativeAreas(guides,language) : []
      ])
      return new Map<string,AdministrativeAssignment>([...located,...assigned])
    }
    lookup().then(locations => {
      if (active) setResult({page,language,locations})
    }, () => {
      // Country boundary chunks may not have been cached before going offline.
      if (active) setResult({page,language,locations:new Map(),failed:true})
    })
    return () => {active=false}
  },[page,language])
  return result?.page===page && result.language===language ? result : undefined
}

export function GeographicTree({page,...props}:Props & {page:PageData}) {
  const {ctx,state,setState} = props
  const {t} = ctx
  const {items} = page
  const location = useGeography(page,ctx.lang)
  const title = (group:OpeningGroup) => group === 'GYMS' ? t('Climbing gyms','Ginásios de escalada')
    : group === 'SEARCH_AREAS' ? t('Search areas','Zonas de pesquisa') : t('Places to climb','Locais para escalar')
  function records(rows:Item[]) {
    if (rows.every(item=>openingGroup(item.kind)==='PLACES')) return <TreeRows {...props} items={rows} nested />
    return OPENING_GROUPS.map(group=>{
      const entries = rows.filter(item=>openingGroup(item.kind)===group)
      return entries.length ? <section key={group} className="rx-opening">
        <h3>{title(group)}</h3><TreeRows {...props} items={entries} nested />
      </section> : null
    })
  }
  if (!location) return <LoadingIndicator label={t('Loading places…','A carregar locais…')} />
  if (location.failed) return <>
    <p className="rx-hint">{t('Country boundaries unavailable. Showing places directly.','Limites geográficos indisponíveis. A mostrar os locais diretamente.')}</p>
    <TreeRows {...props} items={items} />
  </>
  const countries = groupPlaces(items,location.locations,ctx.lang)
  function level(groups:AreaBranch[], subdivision:boolean) {
    return <ul className={subdivision ? 'rx-branch' : 'rx-group rx-tree'}>{groups.map(group=>{
      const key = group.id
      const expanded = state.geography.get(key) ?? state.openCountries
      const name = group.name ?? (subdivision ? t('Subdivision unknown','Subdivisão desconhecida') : t('Country unknown','País desconhecido'))
      const label = subdivision ? t('Subdivision','Subdivisão') : t('Country','País')
      const flag = subdivision ? null : countryFlag(key)
      const Icon = !group.name ? MapPinOff : subdivision ? MapIcon : Globe2
      return <li key={key}>
        <button type="button" className="rx-node rx-row rx-geography" data-level={subdivision?'subdivision':'country'}
          aria-expanded={expanded} onClick={()=>setState({...state,geography:new Map(state.geography).set(key,!expanded)})}>
          <ChevronRight className="rx-direction" size={17} aria-hidden />
          {flag ? <span className="rx-flag" aria-hidden="true">{flag}</span> :
            <span className="rx-icon"><Icon aria-hidden /></span>}
          <span className="rx-entry"><strong>{name}</strong><small>{label}</small></span>
          {group.matches>0 && <span className="rx-count">{countLabel(props,group.matches)}</span>}
        </button>
        {expanded && (group.children.length ? level(group.children,true) : records(group.items))}
      </li>
    })}</ul>
  }
  return <>{level(countries,false)}
    {countries.some(group=>group.name) && <small className="rx-attribution">{ADMINISTRATIVE_ATTRIBUTION}</small>}
  </>
}

function Children({props, path, offset=0}: {props:Props; path:string[]; offset?:number}) {
  const {ctx} = props
  const {t} = ctx
  const params = new URLSearchParams(props.request)
  params.set('parent',path.at(-1)!)
  params.set('limit','36')
  params.set('offset',String(offset))
  const {data,failed,retry} = useRead<PageData>(ctx,browsePath('items',params,ctx.access),{acrossRefresh:true})
  const [more,setMore] = useState(false)
  if (failed) return <Button flat onClick={retry}>{t('Could not load. Retry','Erro ao carregar. Tentar de novo')}</Button>
  if (!data) return <LoadingIndicator label={t('Loading places…','A carregar locais…')} />
  const items = data.items.filter(item => !path.includes(item.id))
  const next = offset + data.items.length
  return <>
    {items.length > 0 ? <TreeRows {...props} items={items} path={path} /> :
      <p className="rx-hint">{t('No matching items','Sem correspondências')}</p>}
    {!!items.length && next < data.total && (more ?
      <Children key={next} props={props} path={path} offset={next} /> :
      <Button flat fullWidth onClick={() => setMore(true)}>{t('Show more','Mostrar mais')} · {data.total-next}</Button>)}
  </>
}

export function TreeRows({items,path=[],nested=false,...props}:Props & {items:Item[]; path?:string[]; nested?:boolean}) {
  const {ctx,choose,locate,state,setState} = props
  const {t} = ctx
  const access = items.find(row => ['PARKING','APPROACH'].includes(row.kind))
  return <ul className={nested || path.length ? 'rx-branch' : 'rx-group rx-tree'}>
    {items.map(row => {
      const name = entryName(row,t)
      const count = row.details.matches ?? 0
      const expanded = !!row.hasChildren && (state.expanded.get(row.id) ?? (state.automatic && path.length < 6))
      const note = row.hasChildren && count ? countLabel(props,count) : undefined
      return <li key={row.id}>
        {access === row && path.length > 0 && <h4 className="rx-access-heading">{t('Access','Acesso')}</h4>}
        <div className="rx-node" data-open={expanded}>
          {row.hasChildren ? <button type="button" className="rx-expand" aria-expanded={expanded}
            aria-label={(expanded ? t('Collapse ','Recolher ') : t('Expand ','Expandir ')) + name}
            onClick={() => setState({...state,expanded:new Map(state.expanded).set(row.id,!expanded)})}>
            <ChevronRight size={17} aria-hidden />
          </button> : <span className="rx-leaf" />}
          <Row ctx={ctx} entry={row} nested note={note} active={ctx.params.get('selected') === row.id} onChoose={() => choose(row)} />
          {placement(row).pin && <Button flat aria-label={t('Show on map','Ver no mapa')+' · '+name}
            icon={<MapPinned size={17} />} onClick={() => locate(row)} />}
        </div>
        {row.hasChildren && (expanded || state.expanded.has(row.id)) &&
          <div hidden={!expanded}><Children props={props} path={[...path,row.id]} /></div>}
      </li>
    })}
  </ul>
}
