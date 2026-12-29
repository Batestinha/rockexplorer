import type {GuideLine, Point} from './records'
import type {Panel} from './album'

type Badge={x:number;y:number;half:number;leader:Point[]}

// All rendering (including the enlarged photo) uses the crop's own viewBox.
export function guideLayout(lines:GuideLine[],crop:Panel,size:Point) {
  const width=crop.width*size[0],height=crop.height*size[1]
  const unit=Math.min(width,height)/100
  const projected=lines.map(line=>({
    ...line,points:line.points.map((p):Point=>[(p.x-crop.x)*size[0],(p.y-crop.y)*size[1]])
  }))
  const local=(p:{x:number;y:number}):Point=>[p.x*width,p.y*height]
  const half=(text:string)=>unit*Math.max(4,1.5+text.length*1.65)
  const tags=new Map<string,Badge>()
  const overlaps=(x:number,y:number,radius:number)=>{
    for(const t of tags.values())if(Math.abs(x-t.x)<radius+t.half+unit&&Math.abs(y-t.y)<9*unit)return true
    return false
  }
  for(const {placement:p,points,climbId,label} of projected) {
    if(!p)continue
    const [x,y]=local(p)
    const target=p.point===undefined?undefined:points[p.point]
    const leader=target?[[x,y] as Point,...(p.via??[]).map(local),target]:[]
    tags.set(climbId,{x,y,half:half(label),leader})
  }

  // Older sheets have only paths. Prefer a clear endpoint, considering
  // both ends of all paths before placing anything. A shared section
  // is a poor anchor even for the first number drawn.
  const unplaced=projected.filter(line=>!tags.has(line.climbId))
  if(!(unit>0&&Number.isFinite(unit)))return {width,height,unit,projected,tags}
  for(const line of unplaced) {
    const radius=half(line.label)
    const [finish,start]=[line.points[line.points.length-1],line.points[0]]
    const crowded=([x,y]:Point)=>projected.some(other=>other!==line &&
      [other.points[0],other.points[other.points.length-1]].some(([u,v])=>
        Math.abs(u-x)<radius+half(other.label)+unit && Math.abs(v-y)<9*unit))
    const choices=crowded(finish)&&!crowded(start)?[start,finish]:[finish,start]
    const gap=radius+1.5*unit
    let badge:Badge|undefined
    for(const point of choices) {
      const [x,y]=point, dy=point===finish?-5.7*unit:5.7*unit
      for(const [dx,offset] of [[0,dy],[-gap,0],[gap,0],[-gap,dy],[gap,dy],[0,-dy]]) {
        const candidate={x:Math.min(width-gap,Math.max(gap,x+dx)),
          y:Math.min(height-5*unit,Math.max(5*unit,y+offset))}
        if(overlaps(candidate.x,candidate.y,radius))continue
        badge={...candidate,half:radius,leader:[[candidate.x,candidate.y],point]}
        break
      }
      if(badge)break
    }
    // If both ends are crowded, look for the closest free callout
    // around the route, without moving any editorial placement.
    if(!badge) {
      let distance=Infinity
      for(let y=5*unit;y<=height-5*unit;y+=Math.max(9*unit,height/80)) {
        for(let x=gap;x<=width-gap;x+=Math.max(gap*2,width/80)) {
          if(overlaps(x,y,radius))continue
          for(const point of choices) {
            const d=Math.hypot(point[0]-x,point[1]-y)
            if(d>=distance)continue
            distance=d
            badge={x,y,half:radius,leader:[[x,y],point]}
          }
        }
      }
    }
    if(badge)tags.set(line.climbId,badge)
  }
  return {width,height,unit,projected,tags}
}
