import type {GuideLine} from './records'
import type {Panel} from './album'

// Draw the recorded path in its source coordinate system. Anchor the
// number at the finish so lines sharing a start identify their own exit.
export function GuideOverlay({lines,crop,size,active}:{
  lines:GuideLine[]; crop:Panel; size:[number,number]; active?:string
}) {
  const width=crop.width*size[0],height=crop.height*size[1]
  const unit=Math.min(width,height)/100
  const projected=lines.map(line=>{
    const points=line.points.map(p=>[(p.x-crop.x)*size[0],(p.y-crop.y)*size[1]])
    const [x,y]=points.at(-1)!
    return {...line,points,x,y}
  })
  const focus=lines.some(l=>l.climbId===active)
  const ordered=projected.slice().sort((a,b)=>Number(a.climbId===active)-Number(b.climbId===active))
  const placed:{x:number;y:number;half:number}[]=[]
  const tags=projected.map(line=>{
    const half=unit*Math.max(3.6,1.4+line.label.length*1.65)
    const x=Math.min(width-half,Math.max(half,line.x))
    let y=Math.max(3.8*unit,Math.min(height-3.8*unit,line.y-5*unit))
    for(let i=0;i<lines.length&&placed.some(p=>Math.abs(p.x-x)<half+p.half&&Math.abs(p.y-y)<7.6*unit);i++)
      y=Math.min(height-3.8*unit,y+7.6*unit)
    placed.push({x,y,half})
    const selected=line.climbId===active
    return <g key={line.climbId}>
      <line x1={x} y1={y} x2={line.x} y2={line.y} stroke="white" strokeWidth={unit*.5}/>
      <rect x={x-half} y={y-unit*3.5} width={2*half} height={unit*7} rx={unit*2}
        fill={selected?'#fff46b':'#201527'} stroke={selected?'#161819':'white'} strokeWidth={unit*.45}/>
      <text x={x} y={y} fill={selected?'#141414':'white'} fontSize={unit*4.8} fontWeight="bold"
        dominantBaseline="central" textAnchor="middle">{line.label}</text>
    </g>
  })
  return <svg className="rx-guide-overlay" aria-hidden="true" viewBox={`0 0 ${width} ${height}`}>
    {ordered.map(line=>{
      const selected=line.climbId===active
      const points=line.points.map(p=>p.join(',')).join(' ')
      return <g key={line.climbId} data-selected={selected} opacity={focus && !selected ? .58 : 1}
        fill="none" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={selected?undefined:`${unit*2.7} ${unit*2}`}>
        <polyline points={points} stroke={selected?'#18120e':'white'} strokeWidth={(selected?2:1.55)*unit}/>
        <polyline points={points} stroke={selected?'#fff46b':'#dc00bd'} strokeWidth={(selected?1.25:.95)*unit}/>
      </g>
    })}
    {tags}
  </svg>
}
