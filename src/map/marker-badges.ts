// Fixed slots in the face's 40-unit coordinates. One per role, no fallback
// into an empty corner. Discipline is reserved for explicit discipline icons:
// on the map the proportional ring already conveys that information.
export const badgeSlots={
  count:{cx:43,cy:-2,r:9},
  status:{cx:-2,cy:-2,r:7.5},
  development:{cx:-2,cy:42,r:7.5},
  discipline:{cx:42,cy:42,r:7.5},
} as const
// A lead is a record status. Its question mark needs the same diameter as a count.
export const leadBadgeSlot={...badgeSlots.status,r:badgeSlots.count.r}
export const badgeBleed=12
export type BadgeRole=keyof typeof badgeSlots

export function countBox(label:string){
  const {cx,cy,r}=badgeSlots.count
  // Only the outside end grows. The near end never crosses the ring.
  const width=Math.max(2*r,8+7.5*label.length)
  return {x:cx-r,y:cy-r,width,height:2*r,r,font:12,fill:'#142e3d',ink:'#fff'}
}

// Symmetric transparent bleed keeps the face at its original scale and
// geographic centre. The extra pixels are never part of the discipline ring.
function extend(face:ImageData,halfWidth:number,halfHeight:number,paint:(c:CanvasRenderingContext2D)=>void){
  const scale=face.height/40,canvas=document.createElement('canvas')
  canvas.width=face.width+2*Math.ceil((halfWidth-20)*scale)
  canvas.height=face.height+2*Math.ceil((halfHeight-20)*scale)
  const c=canvas.getContext('2d',{willReadFrequently:true})!
  const x=(canvas.width-face.width)/2,y=(canvas.height-face.height)/2
  c.putImageData(face,x,y)
  c.translate(x,y)
  c.scale(scale,scale)
  paint(c)
  return c.getImageData(0,0,canvas.width,canvas.height)
}
export function withCorner(face:ImageData,paint:(c:CanvasRenderingContext2D)=>void){
  return extend(face,20+badgeBleed,20+badgeBleed,paint)
}
export function countFrame(label:string):[number,number]{
  const b=countBox(label)
  return [2*(b.x+b.width-18),66]
}
export function withCount(face:ImageData,label:string,paintStatus?:(c:CanvasRenderingContext2D)=>void){
  const b=countBox(label)
  const [width,height]=countFrame(label)
  return extend(face,width/2,height/2,c=>{
    paintStatus?.(c)
    c.beginPath()
    c.roundRect(b.x,b.y,b.width,b.height,b.r)
    c.lineWidth=3
    c.strokeStyle='white'
    c.stroke()
    c.fillStyle=b.fill
    c.fill()
    c.fillStyle=b.ink
    c.font='bold '+b.font+'px sans-serif'
    c.textAlign='center'
    c.textBaseline='middle'
    c.fillText(label,b.x+b.width/2,b.y+b.r+.5,b.width-5)
  })
}

// DOM map buttons have a fixed footprint. Centre their status indicator
// on the same slot as the bitmap clock, independent of the button size.
export function positionStatus(el:HTMLElement){
  el.style.setProperty('--pin-status-x',badgeSlots.status.cx*2.5+'%')
  el.style.setProperty('--pin-status-y',badgeSlots.status.cy*2.5+'%')
}
