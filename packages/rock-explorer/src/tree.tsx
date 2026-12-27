import { useState } from 'react'
import { Button, LoadingIndicator } from '@topomare/ui'
import { ChevronRight, MapPinned } from 'lucide-react'
import type { Context } from '@rock/contract'
import { Row, entryName } from './entries'
import { useRead, placement, type Item, type PageData } from './records'
import { browsePath } from './visibility'

export type Branches = { scope: string; expanded: Map<string,boolean>; automatic: boolean }
export const closed = (scope:string,automatic=false):Branches => ({scope,expanded:new Map(),automatic})
interface Props {
  ctx:Context
  choose:(row:Item)=>void
  locate:(row:Item)=>void
  request:URLSearchParams
  state:Branches
  setState:(next:Branches)=>void
  filtered:boolean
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

export function TreeRows({items,path=[],...props}:Props & {items:Item[]; path?:string[]}) {
  const {ctx,choose,locate,state,setState,filtered} = props
  const {t} = ctx
  const access = items.find(row => ['PARKING','APPROACH'].includes(row.kind))
  return <ul className={path.length ? 'rx-branch' : 'rx-group rx-tree'}>
    {items.map(row => {
      const name = entryName(row,t)
      const count = row.details.matches ?? 0
      const expanded = !!row.hasChildren && (state.expanded.get(row.id) ?? (state.automatic && path.length < 6))
      const note = row.hasChildren && count ? count.toLocaleString(ctx.lang) + ' ' + (filtered ?
        count === 1 ? t('match','resultado') : t('matches','resultados') :
        count === 1 ? t('climb','escalada') : t('climbs','escaladas')) : undefined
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
