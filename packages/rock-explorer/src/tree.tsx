import {branchRow} from './guide-regions'
import { usePitchDirectory, matchingPitch } from './use-pitch-directory'
import { browseFrame } from './cartography'
import {useBrowsePage} from './LocationScope'
import { useEffect, useRef, useState } from 'react'
import { Button, LoadingIndicator } from '@topomare/ui'
import { ChevronRight, Globe2, Map as MapIcon, MapPinOff, MapPinned } from 'lucide-react'
import type { Context } from '@rock/contract'
import { Row, entryName } from './entries'
import { useRead, placement, type Item } from './records'
import { ADMINISTRATIVE_ATTRIBUTION } from '@topomare/rockexplorer/map/administrative-areas'
import { openingGroup, OPENING_GROUPS, type OpeningGroup } from '@topomare/rockexplorer/climbing/explorer-browse'
import { ObjectIcon } from '@topomare/rockexplorer/ObjectIcon'
import type {LeadSummary} from './exploration'
import {leadTitle} from './leads'
import {GeographicMetrics,geographicSummary} from '@topomare/rockexplorer/GeographicSymbol'
import type {useGeographicIndex} from './geographic-index'
import { branchTarget, countryFlag, selectedBranch, type GeoTarget, type AreaBranch } from './geography'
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
  scopes?:AreaBranch['scopes']
}

function countLabel({ctx,filtered}:Props, count:number) {
  const {t} = ctx
  return count.toLocaleString(ctx.lang) + ' ' + (filtered ?
    count === 1 ? t('match','resultado') : t('matches','resultados') :
    count === 1 ? t('climb','escalada') : t('climbs','escaladas'))
}

function LeadRows({ctx,path}:{ctx:Context;path:string}) {
  const {t}=ctx
  const [more,setMore]=useState(false)
  const {data,failed,retry}=useRead<{leads:LeadSummary[];next:string|null}>(ctx,path)
  if(failed)return <Button flat onClick={retry}>{t('Try again','Tentar novamente')}</Button>
  if(!data)return <LoadingIndicator label={t('Loading…','A carregar…')}/>
  return <>
    {data.leads.map(lead=><li key={lead.id}>
      <button className="rx-row" type="button" onClick={()=>ctx.navigate('lead',{lead:lead.id,selected:null,at:null,reported:null})}>
        <span className="rx-icon"><ObjectIcon kind="LEAD" target={lead.target} areaType={lead.scope==='AREA'?lead.areaType??'UNCLASSIFIED':null} busted={lead.resolution==='BUSTED'}/></span>
        <span className="rx-entry">{leadTitle(lead,t)}{!lead.label&&<small>{lead.id.slice(-6)}</small>}</span>
      </button>
    </li>)}
    {data.next&&(more?<LeadRows ctx={ctx} path={path.split('&after=')[0]+'&after='+data.next}/>:
      <li><Button flat fullWidth onClick={()=>setMore(true)}>{t('Show more','Mostrar mais')}</Button></li>)}
  </>
}

export type GeoNavigation={reveal:GeoTarget|undefined;clearReveal:()=>void;locateArea:(target:GeoTarget)=>void;selectedPath:string[]}
export function GeographicTree({index,nav,...props}:Props & {index:ReturnType<typeof useGeographicIndex>;nav:GeoNavigation}) {
  const {ctx,state,setState} = props
  const {t} = ctx
  const {groups:countries,leadPath}=index
  const applied=useRef<GeoTarget|undefined>(undefined)
  const selection=useRef('')
  const target=nav.reveal
  const focused=useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    if(!countries||index.pending)return
    const geography=new Map(state.geography),expanded=new Map(state.expanded)
    if(target&&applied.current!==target){
      applied.current=target
      const country=countries.find(c=>c.id===target.country)
      if(!country||country.id!==target.area.id&&!country.children.some(c=>c.id===target.area.id)){
        nav.clearReveal()
        return
      }
      geography.set(target.country,true).set(target.area.id,true)
      if(target.listOnly)for(const child of country.children)if(!child.area)geography.set(child.id,true)
      requestAnimationFrame(()=>{
        focused.current?.scrollIntoView({block:'nearest'})
        nav.clearReveal()
      })
    }else if(nav.selectedPath.length && selection.current!==nav.selectedPath.join('/')){
      const path=nav.selectedPath
      const leaf=selectedBranch(countries,path)
      if(!leaf)return
      selection.current=path.join('/')
      geography.set(leaf.country,true).set(leaf.id,true)
      for(const id of path.slice(0,-1))expanded.set(id,true)
    }else return
    setState({...state,geography,expanded})
  },[countries,index.pending,target,nav.selectedPath,state,setState])
  const title = (group:OpeningGroup) => group === 'GYMS' ? t('Climbing gyms','Ginásios de escalada')
    : group === 'SEARCH_AREAS' ? t('Search areas','Zonas de pesquisa') : t('Places to climb','Locais para escalar')
  function records(branch:AreaBranch,nested=true) {
    const {areas,leads}=branch
    const rows=branch.items.flatMap(row=>branchRow(row,branch.scopes?.get(row.id))??[])
    if (!areas.length&&!leads&&rows.every(item=>openingGroup(item.kind)==='PLACES')) return <TreeRows {...props} items={rows} scopes={branch.scopes} nested={nested} />
    const key='leads/'+branch.id
    const open=state.geography.get(key)??false
    const path=leadPath+'&branch='+encodeURIComponent(branch.id)
    return <>{OPENING_GROUPS.map(group=>{
      const entries = rows.filter(item=>openingGroup(item.kind)===group)
      const search=group==='SEARCH_AREAS'&&areas.length>0
      return entries.length||search ? <section key={group} className="rx-opening">
        <h3>{title(group)}</h3>
        {!!entries.length&&<TreeRows {...props} items={entries} scopes={branch.scopes} nested />}
        {search&&<ul className="rx-branch">{areas.map(area=><li key={area.id}>
          <button type="button" className="rx-row" onClick={()=>ctx.navigate('area',{selected:area.id,lead:null,at:null})}>
            <span className="rx-icon"><ObjectIcon kind="SEARCH_AREA" target={area.target} busted={area.state==='BUSTED'}/></span>
            <span className="rx-entry">{area.name}</span>
          </button>
        </li>)}</ul>}
      </section> : null
    })}
    {leads>0&&leadPath&&<section className="rx-opening">
      <button type="button" className="rx-row rx-geography" data-level="leads" aria-expanded={open}
        onClick={()=>setState({...state,geography:new Map(state.geography).set(key,!open)})}>
        <ChevronRight className="rx-direction" size={17} aria-hidden />{t('Leads','Pistas')} · {leads.toLocaleString(ctx.lang)}
      </button>
      {open&&<ul className="rx-branch"><LeadRows key={path} ctx={ctx} path={path}/></ul>}
    </section>}</>
  }
  if (!countries) return <LoadingIndicator label={t('Loading places…','A carregar locais…')} />
  function level(groups:AreaBranch[], subdivision:boolean) {
    return <ul className={subdivision ? 'rx-branch' : 'rx-group rx-tree'}>{groups.map(group=>{
      const key = group.id
      const expanded = state.geography.get(key) ?? state.openCountries
      const name = group.name ?? (subdivision ? t('Subdivision unknown','Subdivisão desconhecida') : t('Country unknown','País desconhecido'))
      const label = subdivision ? t('Subdivision','Subdivisão') : t('Country','País')
      const metrics=geographicSummary(group,props.filtered,ctx.lang).metrics
      const summary=metrics.map(m=>m.label).join(' · ')
      const flag = subdivision ? null : countryFlag(key)
      const Icon = !group.name ? MapPinOff : subdivision ? MapIcon : Globe2
      const area=group.area
      const targetArea=area&&branchTarget(group)
      return <li key={key}>
        <div className="rx-geo-row">
        <button type="button" ref={target?.area.id===key?focused:undefined} className="rx-row rx-geography" data-geo-id={key} data-level={subdivision?'subdivision':'country'}
          aria-expanded={expanded} onClick={()=>setState({...state,geography:new Map(state.geography).set(key,!expanded)})}>
          <ChevronRight className="rx-direction" size={17} aria-hidden />
          {flag ? <span className="rx-flag" aria-hidden="true">{flag}</span> :
            <span className="rx-icon"><Icon aria-hidden /></span>}
          <span className="rx-entry">
            <strong>{name}</strong>
            <small>{label}{group.matches>0 && <> · <span className="rx-count">{countLabel(props,group.matches)}</span></>}</small>
            {summary&&<span role="img" aria-label={summary} title={summary}>
              <GeographicMetrics metrics={metrics} locale={ctx.lang}/>
            </span>}
          </span>
        </button>
        {targetArea&&!targetArea.listOnly&&<Button flat icon={<MapPinned/>} aria-label={t('Show on map','Mostrar no mapa')+' · '+name}
          onClick={()=>nav.locateArea(targetArea)}/>}
        </div>
        {expanded && (group.children.length ? level(group.children,true) : records(group))}
      </li>
    })}</ul>
  }
  return <>
    {index.failed&&<p className="rx-hint">{t('Country boundaries unavailable. Showing saved places directly.','Limites geográficos indisponíveis. A mostrar os locais guardados diretamente.')}</p>}
    {index.partial&&<Button flat onClick={index.retry}>{t('Some discovery data is unavailable. Retry','Faltam dados de exploração. Tentar de novo')}</Button>}
    {index.pending&&<LoadingIndicator label={t('Loading…','A carregar…')}/>}
    {index.failed ? <>
      {level(countries.filter(group=>group.area),false)}
      {countries.filter(group=>!group.area).map(group=><div key={group.id}>{records(group,false)}</div>)}
    </> : level(countries,false)}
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
  const {data,failed,retry} = useBrowsePage(ctx,browsePath('items',params,ctx.access),{acrossRefresh:true})
  const [more,setMore] = useState(false)
  if (failed) return <Button flat onClick={retry}>{t('Could not load. Retry','Erro ao carregar. Tentar de novo')}</Button>
  if (!data) return <LoadingIndicator label={t('Loading places…','A carregar locais…')} />
  const scopes=props.scopes?.get(path[0])
  const items = data.items.flatMap(item=>path.includes(item.id)?[]:branchRow(item,scopes)??[])
  const next = offset + data.items.length
  return <>
    {items.length>0&&<TreeRows {...props} items={items} path={path} />}
    {!items.length&&!offset&&next>=data.total&&<p className="rx-hint">{t('No matching items','Sem correspondências')}</p>}
    {!!data.items.length && next < data.total && (more ?
      <Children key={next} props={props} path={path} offset={next} /> :
      <Button flat fullWidth onClick={() => setMore(true)}>{t('Show more','Mostrar mais')}{!scopes&&' · '+(data.total-next)}</Button>)}
  </>
}

export function TreeRows({items,path=[],nested=false,...props}:Props & {items:Item[]; path?:string[]; nested?:boolean}) {
  const {ctx,choose,locate,state,setState} = props
  const {t} = ctx
  const pitches=usePitchDirectory(ctx,items)
  const access = items.find(row => ['PARKING','APPROACH'].includes(row.kind))
  return <ul className={nested || path.length ? 'rx-branch' : 'rx-group rx-tree'}>
    {items.map(row => {
      const name = entryName(row,t)
      const count = row.details.matches ?? 0
      const expanded = !!row.hasChildren && (state.expanded.get(row.id) ?? (state.automatic && path.length < 6))
      const via=row.details.administrativeScopes?.every(s=>s.recordId!==(row.details.administrative?.recordId??null))
      const note=[via&&t('Matching descendants','Descendentes correspondentes'),row.hasChildren&&count?countLabel(props,count):null].filter(Boolean).join(' · ')
      return <li key={row.id}>
        {access === row && path.length > 0 && <h4 className="rx-access-heading">{t('Access','Acesso')}</h4>}
        <div className="rx-node" data-open={expanded}>
          {row.hasChildren ? <button type="button" className="rx-expand" aria-expanded={expanded}
            aria-label={(expanded ? t('Collapse ','Recolher ') : t('Expand ','Expandir ')) + name}
            onClick={() => setState({...state,expanded:new Map(state.expanded).set(row.id,!expanded)})}>
            <ChevronRight size={17} aria-hidden />
          </button> : <span className="rx-leaf" />}
          <Row ctx={ctx} entry={row} pitch={matchingPitch(row,pitches.data)} nested note={note} active={ctx.params.get('selected') === row.id} onChoose={() => choose(row)} />
          {(placement(row).pin || browseFrame(row)) && <Button flat aria-label={t('Show on map','Ver no mapa')+' · '+name}
            icon={<MapPinned size={17} />} onClick={() => locate(row)} />}
        </div>
        {row.hasChildren && (expanded || state.expanded.has(row.id)) &&
          <div hidden={!expanded}><Children props={props} path={[...path,row.id]} /></div>}
      </li>
    })}
  </ul>
}
