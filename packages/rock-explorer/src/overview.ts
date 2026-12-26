// Pack discovery labels in screen space. Only the label moves. Geographic
// anchors, selection, group bounds and the members used by the chooser stay put.
export type Slot = {x:number; y:number; radius:number}
export function reserveLabel(taken:Slot[], anchor:Slot, width:number, height:number):[number,number] {
  const {x,y,radius}=anchor
  const clear=(dx:number,dy:number)=>!taken.some(p=>
    (p.x-x-dx)**2+(p.y-y-dy)**2 < (p.radius+radius+4)**2)
  const fits=(p:number,d:number,size:number)=>d===0 || (p+d>=radius&&p+d<=size-radius)
  if(!clear(0,0)&&x>=0&&y>=0&&x<=width&&y<=height){
    for(let distance=6;distance<=48;distance+=6){
      for(let i=0;i<16;i++){
        const angle=i*Math.PI/8
        const dx=Math.round(distance*Math.cos(angle)),dy=Math.round(distance*Math.sin(angle))
        if(fits(x,dx,width)&&fits(y,dy,height)&&clear(dx,dy)){
          taken.push({x:x+dx,y:y+dy,radius})
          return [dx,dy]
        }
      }
    }
  }
  taken.push(anchor)
  return [0,0]
}
