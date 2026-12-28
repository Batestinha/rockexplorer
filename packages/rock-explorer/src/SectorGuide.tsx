import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@topomare/ui'
import { MapPinned } from 'lucide-react'
import type { Context } from '@rock/contract'
import { sortChildren } from '@topomare/rockexplorer/climbing/explorer-browse'
import { Gallery } from './gallery'
import { GuideName, guideLabel } from './entries'
import { placement, useRead, type Item } from './records'
import { guideAlbum, type Slide } from './album'
import type { GuideActions } from './guide'

type Props={ctx:Context; guide:GuideActions}
type RockProps=Props & {rock:Item; slides:Slide[]; problems:Item[]}

function RockContent({ctx,rock,slides,problems}:RockProps) {
  const result=useRead<Item>(ctx,'/v1/explorer/detail?'+new URLSearchParams({id:rock.id}),{acrossRefresh:true})
  const holder=result.data
  if(result.loading&&!holder)return <small role="status">{ctx.t('Loading…','A carregar…')}</small>
  if(!holder || holder.id!==rock.id || holder.parentId!==rock.parentId || holder.kind!=='BOULDER')
    return <Button onClick={result.retry}>{ctx.t('Retry boulder','Tentar novamente')}</Button>
  return <Gallery ctx={ctx} item={holder} rows={problems} panels={slides}/>
}

// Keep anchors for every rock. Distant galleries release their images and subscriptions
// while reserving the measured space, so going back up does not shift the next heading.
function Rock(props:RockProps) {
  const {ctx,rock,guide}=props
  const ref=useRef<HTMLElement>(null)
  const [near,setNear]=useState(false)
  const height=useRef(0)
  useLayoutEffect(()=>{
    const node=ref.current!
    const observer=new IntersectionObserver(([entry])=>{
      if(!entry.isIntersecting && (node.contains(document.activeElement)||node.querySelector('[aria-expanded=true],form')))return
      setNear(entry.isIntersecting)
    },{root:node.closest('.rx-scroll'),rootMargin:'540px 0px'})
    observer.observe(node)
    return ()=>observer.disconnect()
  },[])
  useLayoutEffect(()=>{
    if(!near)return
    const node=ref.current!
    const resize=new ResizeObserver(()=>{if(node.offsetHeight&&!node.querySelector('[role=status]'))height.current=node.offsetHeight})
    resize.observe(node)
    return ()=>resize.disconnect()
  },[near])
  return <section ref={ref} className="rx-rock" data-rock={rock.id} data-near={near} style={{'--rock-size':(height.current||320)+'px'} as React.CSSProperties}>
    <div className="rx-rock-head">
      <button type="button" onClick={()=>ctx.navigate('explore',{selected:rock.id})}>
        <GuideName item={rock} t={ctx.t}/>
      </button>
      {placement(rock).pin && <Button flat icon={<MapPinned/>} aria-label={ctx.t('Locate','Localizar')+' · '+rock.name}
        onClick={()=>guide.locate(rock)}/>}
    </div>
    {near && <RockContent {...props}/>}
  </section>
}

export function SectorGuide({ctx,item,rows,guide}:Props & {item:Item;rows:Item[]}) {
  const root=useRef<HTMLDivElement>(null)
  const {rocks,problems,panels,overview}=useMemo(()=>{
    const children = new Map(item.view?.children.map(child => [child.id,child]))
    const rocks = sortChildren(rows.filter(r=>r.parentId===item.id&&r.kind==='BOULDER').map(rock => {
      const printedLabel = rock.printedLabel ?? children.get(rock.id)?.printedLabel
      return printedLabel ? {...rock,printedLabel} : rock
    }),item.details.childFacts??{},'ORDER')
    const problems=new Map(rocks.map(r=>[r.id,[] as Item[]]))
    const panels=new Map(rocks.map(r=>[r.id,[] as Slide[]]))
    for(const row of rows)if(row.parentId && row.kind==='PROBLEM')problems.get(row.parentId)?.push(row)
    const overview:Slide[]=[]
    for(const slide of guideAlbum(item,rows)){
      const local=slide.rock && panels.get(slide.rock)
      if(local)local.push(slide)
      else overview.push(slide)
    }
    return {rocks,problems,panels,overview}
  },[item,rows])
  const {jump,highlight}=guide
  useEffect(()=>{
    const node=root.current!
    const pane=node.closest('.rx-scroll')!
    const anchors=new Map(Array.from(node.querySelectorAll<HTMLElement>('[data-rock]'),el=>[el.dataset.rock!,el]))
    // A long jump crosses unmeasured photos. Keep the requested heading in
    // place as they load, until the reader takes over scrolling again.
    let target:HTMLElement|undefined
    const release=()=>{target=undefined}
    const gestures=['pointerdown','wheel','touchstart','keydown']
    for(const type of gestures)pane.addEventListener(type,release,{passive:true})
    const align=()=>{
      if(!target||!pane.clientHeight)return
      const delta=target.getBoundingClientRect().top-pane.getBoundingClientRect().top-4
      if(Math.abs(delta)>1)pane.scrollTop+=delta
    }
    const size=new ResizeObserver(align)
    size.observe(node)
    jump.current=id=>{
      target=anchors.get(id)
      if(!target)return false
      align()
      highlight(id)
      return true
    }
    // A thin horizontal strip works for both short entries and very tall topos.
    let observer:IntersectionObserver|undefined
    const resize=new ResizeObserver(()=>{
      observer?.disconnect()
      const h=pane.clientHeight
      if(!h)return
      const y=Math.min(96,Math.floor(h/3))
      const active=new Set<Element>()
      observer=new IntersectionObserver(entries=>{
        for(const entry of entries) {
          if(entry.isIntersecting)active.add(entry.target)
          else active.delete(entry.target)
        }
        highlight(target?.dataset.rock??[...active][0]?.getAttribute('data-rock')??undefined)
      },{root:pane,rootMargin:'-'+y+'px 0px -'+(h-y-1)+'px 0px'})
      for(const el of anchors.values())observer.observe(el)
    })
    resize.observe(pane)
    return ()=>{
      for(const type of gestures)pane.removeEventListener(type,release)
      size.disconnect();resize.disconnect();observer?.disconnect()
      jump.current=null;highlight(undefined)
    }
  },[rocks,jump,highlight])
  return <div className="rx-guide" ref={root}>
    {rocks.length>1&&<label className="rx-jump">{ctx.t('Jump to boulder','Ir para o bloco')}
      <select value="" onChange={e=>jump.current?.(e.target.value)}>
        <option value="">{rocks.length} {ctx.t('boulders','blocos')}</option>
        {rocks.map(r=><option key={r.id} value={r.id}>{[guideLabel(r), r.name||ctx.t('Unnamed','Sem nome')].filter(Boolean).join(' · ')}</option>)}
      </select>
    </label>}
    <Gallery item={item} ctx={ctx} rows={rows} overview={overview} guide={guide}/>
    {rocks.map(rock=><Rock key={rock.id} ctx={ctx} guide={guide} rock={rock} slides={panels.get(rock.id)!} problems={problems.get(rock.id)!}/>)}
  </div>
}
