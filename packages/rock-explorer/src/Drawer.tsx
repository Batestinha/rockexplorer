import { useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { Translate } from './records'

type Props = {
  mobile: boolean; resizable: boolean; full: boolean; setFull: (full:boolean)=>void
  hidden: boolean; title: ReactNode; actions: ReactNode; children: ReactNode; t: Translate
}

/** Keep the same scroll container and MapLibre instance at both stops. */
export function Drawer({mobile,resizable,full,setFull,hidden,title,actions,children,t}:Props) {
  const panel=useRef<HTMLElement>(null)
  const origin=useRef<{start:number;size:number;travel:number} | null>(null)
  const [width,setWidth]=useState<number>()
  const [height,setHeight]=useState<number>()
  const label=full?t('Half open','Abrir até meio'):t('Expand details','Expandir detalhes')
  const resize=(value:number)=>{
    const total=panel.current?.parentElement?.clientWidth ?? window.innerWidth
    setWidth(Math.min(total-270,Math.max(320,value)))
  }
  return <section ref={panel} className="rx-pane" hidden={hidden} tabIndex={-1}
    aria-label={t('Details','Detalhes')} data-stop={mobile ? full?'full':'half' : undefined}
    style={{flexBasis:mobile?height:resizable?width:undefined}}>
    <div className="rx-meta">
    {mobile ? <button className="rx-drawer-grip" type="button" aria-label={label} aria-expanded={full}
      onPointerDown={e=>{
        if(e.button!==0 || !e.isPrimary)return
        origin.current={start:e.clientY,size:panel.current!.clientHeight,travel:0}
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e=>{
        const drag=origin.current
        if(!drag||!e.isPrimary)return
        drag.travel=drag.start-e.clientY
        const max=panel.current!.parentElement!.clientHeight
        setHeight(Math.min(max,Math.max(Math.min(drag.size,max/2),drag.size+drag.travel)))
      }}
      onPointerUp={e=>{
        const drag=origin.current
        if(!drag||!e.isPrimary)return
        if(Math.abs(drag.travel)>8)setFull(drag.travel>0)
        else setFull(!full)
        origin.current=null
        setHeight(undefined)
      }}
      onPointerCancel={()=>{origin.current=null;setHeight(undefined)}}
      onClick={e=>{if(e.detail===0)setFull(!full)}}
      onKeyDown={e=>{
        if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();setFull(e.key==='ArrowUp')}
      }}>
      {full?<ChevronDown size={18}/>:<ChevronUp size={18}/>}
      <strong>{title}</strong>
    </button> : <strong>{title}</strong>}
    {actions}
    </div>
    {resizable && <button className="rx-resize" type="button" aria-label={t('Resize details','Redimensionar detalhes')}
      onPointerDown={e=>{
        origin.current={start:e.clientX,size:panel.current!.clientWidth,travel:0}
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e=>{const drag=origin.current;if(drag)resize(drag.size+drag.start-e.clientX)}}
      onLostPointerCapture={()=>{origin.current=null}}
      onDoubleClick={()=>setWidth(undefined)}
      onKeyDown={e=>{
        if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
          e.preventDefault();resize(panel.current!.clientWidth+(e.key==='ArrowLeft'?32:-32))
        }
      }}/>}
    {children}
  </section>
}
