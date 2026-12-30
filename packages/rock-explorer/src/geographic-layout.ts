interface Size {width:number;height:number}
interface Point {x:number;y:number}
export type Box=Point&Size

const sides=[[0,-1],[0,1],[-1,0],[1,0]] as const
const corners=[[-1,-1],[1,-1],[-1,1],[1,1]] as const
const normal=[...sides,...corners],crowded=[...corners,...sides]
const leftFirst=[sides[2],sides[3],sides[0],sides[1],...corners]
const rightFirst=[sides[3],sides[2],sides[0],sides[1],...corners]
export interface LabelPlacement {direction:typeof normal[number];index:number;gap:number}
const intersects=(a:Box,b:Box,gap:number)=>a.x<b.x+b.width+gap&&a.x+a.width+gap>b.x&&a.y<b.y+b.height+gap&&a.y+a.height+gap>b.y
const near=(box:Box,p:Point,r:number)=>p.x>box.x-r&&p.x<box.x+box.width+r&&p.y>box.y-r&&p.y<box.y+box.height+r
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value))

// Reuse the anchor-relative placement, never the projected pixels. Keep the
// same clearance as the location dot moves closer to the anchor.
function* placements(point:Point,anchors:Point[],sizes:Size[],gap:number,previous?:LabelPlacement){
  if(previous){
    if(sizes[previous.index])yield previous
    // Try shortening a long name before changing sides.
    for(const index of sizes.keys()){
      if(index!==previous.index)yield {...previous,index}
    }
  }
  // Scale changes pixel distances, but preserves which neighbour is closest.
  // Point labels away from one another so the space between dots can shrink.
  let distance=Infinity,directions=normal,nearby=0
  for(const anchor of anchors){
    const dx=anchor.x-point.x,dy=anchor.y-point.y,d=dx*dx+dy*dy
    if(Math.abs(dx)<44&&Math.abs(dy)<44)nearby++
    if(d>0&&d<distance){
      distance=d
      directions=dx===0?normal:dx>0?leftFirst:rightFirst
    }
  }
  for(const direction of nearby>=3?crowded:directions){
    for(const index of sizes.keys()){
      if(previous?.direction===direction&&previous.gap===gap)continue
      yield {direction,index,gap}
    }
  }
}

// Reserve every projected dot before placing the first label. Near a group of
// three or more, leave the opposite corners free for the next labels.
export function placeLabel(point:Point,screen:Size,sizes:Size[],used:Box[],anchors:Point[]=[point],location?:Point,previous?:LabelPlacement){
  const {x,y}=point
  if(x<0||y<0||x>screen.width||y>screen.height)return
  const dot={x:x-4,y:y-4,width:8,height:8}
  if(used.some(b=>intersects(dot,b,2)))return
  const margin=7,locationRadius=10
  const gap=location?locationRadius+6:10
  const showLine=!location||Math.hypot(location.x-x,location.y-y)>locationRadius+6
  for(const preference of placements(point,anchors,sizes,gap,previous)){
    const {direction:[dx,dy],index,gap:offset}=preference
    const {width,height}=sizes[index]!
    if(!width||!height||width>screen.width-margin*2||height>screen.height-margin*2)continue
    const left=clamp(x-width/2+dx*(width/2+offset),margin,screen.width-width-margin)
    const top=clamp(y-height/2+dy*(height/2+offset),margin,screen.height-height-margin)
    const box={x:left,y:top,width,height}
    if(used.some(b=>intersects(box,b,4)))continue
    if(anchors.some(p=>near(box,p,7))||location&&near(box,location,locationRadius+3))continue

    // Reserve the entire connector, including the end hidden behind the label.
    // A displaced label must never draw through a neighbour to reach its dot.
    const ax=clamp(x-left,10,width-10),ay=clamp(y-top,10,height-10)
    const endX=left+ax,endY=top+ay
    const line={x:Math.min(x,endX),y:Math.min(y,endY),width:Math.abs(endX-x),height:Math.abs(endY-y)}
    if(used.some(b=>intersects(line,b,3)))continue
    // Two nearly coincident dots share the same origin. The first takes priority.
    if(anchors.some(p=>!near(dot,p,6)&&near(line,p,6)))continue
    if(showLine&&location&&near(line,location,locationRadius+2))continue
    return {box,index,ax,ay,line,dot,showLine,preference}
  }
}

// A wide label may fit in an early slot that leaves a neighbour no legal
// connector. Try the occluded label first and keep only a strict improvement.
// Never move a coincident lower-priority dot ahead on a tie.
export function layoutLabels(anchors:Point[],screen:Size,sizes:Size[][],controls:Box[],location?:Point,previous?:Array<LabelPlacement|undefined>){
  const indices=anchors.map((_,i)=>i)
  const fit=(order:number[],memory?:Array<LabelPlacement|undefined>)=>{
    const used=controls.slice(),slots:Array<ReturnType<typeof placeLabel>>=Array(indices.length).fill(undefined)
    let count=0
    for(const i of order){
      const slot=placeLabel(anchors[i]!,screen,sizes[i]!,used,anchors,location,memory?.[i])
      if(slot){
        used.push(slot.box,slot.line,slot.dot)
        count++
        slots[i]=slot
      }
    }
    return {count,slots}
  }
  let best=fit(indices,previous)
  const visible=indices.filter(i=>{
    const p=anchors[i]!
    return p.x>=0&&p.x<=screen.width&&p.y>=0&&p.y<=screen.height
  })
  if(visible.length<=32){
    let attempts=0
    for(const i of visible){
      if(best.slots[i])continue
      if(++attempts>8)break
      const candidate=fit([i,...visible.filter(k=>k!==i)])
      if(candidate.count>best.count)best=candidate
    }
  }
  return best.slots
}
