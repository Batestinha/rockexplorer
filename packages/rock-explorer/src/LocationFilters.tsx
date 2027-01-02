import {useMemo,useState} from 'react'
import {Button,Input,LoadingIndicator} from '@topomare/ui'
import {ChevronDown,X} from 'lucide-react'
import type {Context} from '@rock/contract'
import {ADMINISTRATIVE_ATTRIBUTION} from '@topomare/rockexplorer/map/administrative-areas'
import {foldText} from '@topomare/rockexplorer/climbing/explorer-browse'
import {useRead,type PageData} from './records'
import {browsePath} from './visibility'
import {readRoots} from './geography'
import {locationsOf} from './location-pages'
import {levels,locationOptions,selectedIds,titles,type Level} from './location-filter'

type Props={ctx:Context;values:URLSearchParams;change:(level:Level,text:string)=>void}
const kinds:Partial<Record<Level,string>>={regions:'REGION',areas:'AREA',sectors:'SECTOR'}

export function LocationFilters(props:Props){
  const {ctx,values}=props
  const {t,lang}=ctx
  const [open,setOpen]=useState<Level>()
  const needed=open!==undefined||levels.some(level=>values.has(level))
  const path=browsePath('items',new URLSearchParams({mode:'TREE',outline:'true',limit:'500',offset:'0'}),ctx.access)
  const load=useMemo(()=>async (_key:string,read:(url:string)=>Promise<PageData>)=>{
    const roots=await readRoots(path,read)
    return {rows:roots.items,...await locationsOf(roots.items,lang)}
  },[path,lang])
  const roots=useRead<Awaited<ReturnType<typeof load>>,PageData>(ctx,needed?path+'#'+lang:null,{load})
  return <fieldset className="rx-locations">
    <legend>{t('Location','Localização')}</legend>
    <small>{t('Matches any selected place and its contents.','Inclui qualquer local selecionado e o que contém.')}</small>
    {roots.failed&&<Button flat type="button" onClick={roots.retry}>{t('Could not load places. Retry','Erro ao carregar locais. Tentar de novo')}</Button>}
    {roots.data?.incomplete&&<small role="status">{t('Some boundaries are unavailable. Location options may be incomplete.','Alguns limites estão indisponíveis. As opções de localização podem estar incompletas.')}</small>}
    {levels.map(level=><LocationLevel key={level} {...props} level={level} roots={roots.data} unavailable={roots.failed} expanded={open===level}
      onExpand={()=>setOpen(open===level?undefined:level)}/>)}
  </fieldset>
}

function LocationLevel({ctx,values,change,level,expanded,onExpand,roots,unavailable}:Props&{
  level:Level;expanded:boolean;onExpand:()=>void;unavailable?:boolean
  roots?:{rows:PageData['items']}&Awaited<ReturnType<typeof locationsOf>>
}){
  const {t,lang}=ctx
  const [text,search]=useState('')
  const selected=new Set(selectedIds(values,level))
  const kind=kinds[level]
  // Opening the dialog alone reads nothing. Country and subdivision share
  // the top level, and each other picker reads only its own kind on demand.
  const path=kind&&(expanded||selected.size)?browsePath('items',new URLSearchParams({mode:'FLAT',kind,limit:'500',offset:'0'}),ctx.access):null
  const page=useRead<PageData>(ctx,path,{load:readRoots})
  const items=useMemo(()=>{
    const rows=kind?page.data?.items:roots?.rows
    return roots&&rows?locationOptions(rows,roots.areas,lang,level):undefined
  },[kind,page.data,roots,lang,level])
  const term=foldText(text).trim()
  const matches=expanded&&items?items.filter(item=>foldText(item.name+' '+item.context).includes(term)):[]
  const toggle=(id:string)=>{
    const next=new Set(selected)
    if(next.has(id))next.delete(id)
    else next.add(id)
    change(level,next.size?JSON.stringify([...next]):'')
  }
  const name=titles(t)[level]
  return <div className="rx-location-level">
    <button type="button" aria-expanded={expanded} aria-controls={'rx-'+level}
      onClick={()=>{search('');onExpand()}}>
      {name}<span>{selected.size||t('Any','Qualquer')}</span><ChevronDown size={16}/>
    </button>
    {!!selected.size&&items&&<div className="rx-location-tags">{[...selected].map(id=>{
      const item=items.find(row=>row.id===id)
      const title=item?.label??t('Unavailable place','Local indisponível')
      const description=item?.context?item.name+' · '+item.context:title
      return <button type="button" key={id} title={item?.context} aria-label={t('Remove','Remover')+' '+description} onClick={()=>toggle(id)}>{title}<X size={14}/></button>
    })}</div>}
    <div id={'rx-'+level} hidden={!expanded}>
      {page.failed?<Button flat type="button" onClick={page.retry}>{t('Could not load places. Retry','Erro ao carregar locais. Tentar de novo')}</Button>
        :expanded&&!unavailable&&(!items?<LoadingIndicator label={t('Loading places…','A carregar locais…')}/>:<>
          <Input type="search" aria-label={name} placeholder={t('Name or parent','Nome ou local superior')}
            value={text} onChange={event=>search(event.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}/>
          <div className="rx-location-options">
            {!matches.length&&<small>{t('No matching places','Sem locais correspondentes')}</small>}
            {matches.map(item=><label key={item.id}>
              <input type="checkbox" checked={selected.has(item.id)} onChange={()=>toggle(item.id)}/>
              <span>{item.name}{item.context&&<small>{item.context}</small>}</span>
            </label>)}
          </div>
          {!kind&&<small className="rx-attribution">{ADMINISTRATIVE_ATTRIBUTION}</small>}
        </>)}
    </div>
  </div>
}
