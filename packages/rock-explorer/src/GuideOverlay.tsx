import type {GuideLine} from './records'
import type {Panel} from './album'
import {guideLayout} from './guide-labels'

export function GuideOverlay({lines,crop,size,active,selectedIds}:{
  lines:GuideLine[]; crop:Panel; size:[number,number]; active?:string; selectedIds?:ReadonlySet<string>
}) {
  const {width,height,unit,projected,tags}=guideLayout(lines,crop,size)
  const chosen=(id:string)=>selectedIds?.has(id)??id===active
  const focus=lines.some(l=>chosen(l.climbId))
  const ordered=projected.slice().sort((a,b)=>Number(chosen(a.climbId))-Number(chosen(b.climbId)))
  return <svg className="rx-guide-overlay" aria-hidden="true" viewBox={`0 0 ${width} ${height}`}>
    {ordered.map(line=>{
      const selected=chosen(line.climbId)
      const gaps=new Set(line.gaps)
      const parts:string[][]=[[]]
      line.points.forEach((point,i)=>{
        if(gaps.has(i-1))parts.push([])
        parts[parts.length-1]!.push(point.join(','))
      })
      return <g key={line.climbId} data-path={selectedIds?line.climbId:undefined} data-selected={selected} opacity={focus && !selected ? .58 : 1}
        fill="none" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={selected?undefined:`${unit*2.7} ${unit*2}`}>
        {parts.filter(part=>part.length>1).map((part,i)=><g key={i}>
        <polyline points={part.join(' ')} stroke={selected?'#18120e':'white'} strokeWidth={(selected?2:1.55)*unit}/>
        <polyline points={part.join(' ')} stroke={selected?'#fff46b':'#dc00bd'} strokeWidth={(selected?1.25:.95)*unit}/>
        </g>)}
      </g>
    })}
    {ordered.map(({climbId})=>{
      const leader=tags.get(climbId)?.leader
      if(!leader?.length)return null
      const points=leader.map(p=>p.join(',')).join(' ')
      return <g key={climbId} fill="none" strokeLinejoin="round">
        <polyline points={points} stroke="#161819" strokeWidth={unit*1.15}/>
        <polyline points={points} stroke={chosen(climbId)?'#fff46b':'white'} strokeWidth={unit*.65}/>
      </g>
    })}
    {ordered.map(({climbId,label})=>{
      const badge=tags.get(climbId)
      if(!badge)return null
      const {x,y,half}=badge,selected=chosen(climbId)
      return <g key={climbId} data-label={label}>
        <rect x={x-half} y={y-unit*3.8} width={2*half} height={unit*7.6} rx={unit*1.9}
          fill={selected?'#fff46b':'#201527'} stroke={selected?'#161819':'white'} strokeWidth={unit*.45}/>
        <text x={x} y={y} fill={selected?'#141414':'white'} fontSize={unit*5.1} fontWeight="bold"
          dominantBaseline="central" textAnchor="middle">{label}</text>
      </g>
    })}
  </svg>
}
