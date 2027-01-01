import {createPortal} from 'react-dom'
import type {Context} from '@rock/contract'
import type {SegmentFrame} from './records'
import {GuideOverlay} from './GuideOverlay'

const matches=(s:SegmentFrame['segments'][number],active:string|undefined)=>
  s.id===active||s.bindings.some(b=>b.id===active||b.routeId===active)

export function SegmentOverlay({frame,active}:{frame:SegmentFrame;active?:string}){
  // The drawing key is local to this SVG. Never use a climb ID for a
  // segment, or a segment ID to navigate to a catalogue record.
  const [width,height]=frame.size
  const lines=frame.segments.map(s=>({climbId:s.id,label:s.mark,points:s.points,placement:s.placement}))
  const selected=new Set(frame.segments.filter(s=>matches(s,active)).map(s=>s.id))
  return <>
    <GuideOverlay lines={lines} crop={{x:0,y:0,width:1,height:1}} size={frame.size} selectedIds={selected}/>
    <svg className="rx-guide-overlay" aria-hidden="true" viewBox={`0 0 ${width} ${height}`}>
      <circle data-stance={frame.stance.id} cx={frame.stance.x*width} cy={frame.stance.y*height}
        r={Math.min(width,height)*.013} stroke="#171817" strokeWidth={Math.min(width,height)*.005} fill="white"/>
    </svg>
  </>
}

export function SegmentLegend({ctx,frame,active,title,focus,follow}:{ctx:Context;frame:SegmentFrame;active:string;
  follow:(target:string,segment:string)=>void
  title:HTMLSpanElement|null;focus:(id?:string)=>void}){
  const {t}=ctx
  const source=(digest:string)=>{
    const ref=frame.sources.find(x=>x.sha256===digest)!
    return t('Gallery','Galeria')+' '+ref.gallery+' · '+t('Image','Imagem')+' '+ref.entry+
      (ref.variant==='original'?t(' (original)',' (original)'):t(' (indexed)',' (indexada)'))
  }
  return <section className="rx-segments" data-version={frame.version}>
    <strong>{source(frame.source)} · {t('Segments at the stance','Troços na reunião')}</strong>
    <ol className="rx-group">{frame.segments.map(s=>{
      const selected=matches(s,active)
      const side=s.side==='ENTRY'?t('Entry','Entrada'):t('Exit','Saída')
      const status=[side,s.optional&&t('Optional','Opcional'),!s.bindings.length&&t('Unassigned','Sem associação'),
        s.uncertainty&&t('Uncertain','Incerto')+' · '+s.uncertainty].filter(Boolean).join(' · ')
      return <li key={s.id} data-segment={s.id} data-side={s.side} data-mark={s.mark} data-selected={selected}>
        {title&&selected&&createPortal(<strong>{s.mark} · {status}</strong>,title)}
        <button type="button" className="rx-row" aria-pressed={active===s.id}
          onClick={()=>focus(active===s.id?undefined:s.id)}>
          <strong className="rx-num">{s.mark}</strong><span className="rx-entry">{status}</span>
        </button>
        {s.bindings.map(b=>{
          const missing=ctx.hasSavedDetail?.(b.id,b.id===b.routeId?'ROUTE':'PITCH')===false
          return <div className="rx-legend-row" key={b.routeId}>
            <button type="button" className="rx-row" disabled={missing} data-binding={b.id} data-route={b.routeId} data-mark={s.mark} aria-current={active===b.id||undefined}
              onClick={()=>{follow(b.id,s.id);ctx.navigate('explore',{selected:b.id})}}>
              <span className="rx-entry"><span className="rx-legend-title"><strong>{b.name||t('Climb','Escalada')}</strong></span></span>
            </button>
            {missing&&<small>{t('Detail not saved','Detalhe não guardado')}</small>}
          </div>
        })}
        {s.readings.map((r,i)=><small key={i}>{[source(r.source),r.mark,r.grade,r.uncertainty].filter(Boolean).join(' · ')}</small>)}
        {frame.connections.filter(c=>c.entry===s.id).map(c=>
          <small key={c.exit} data-exit={c.exit}>{t('To exit','Para a saída')} {frame.segments.find(v=>v.id===c.exit)!.mark}
            {c.uncertainty&&' · '+t('Uncertain','Incerto')+' · '+c.uncertainty}</small>)}
      </li>
    })}</ol>
  </section>
}
