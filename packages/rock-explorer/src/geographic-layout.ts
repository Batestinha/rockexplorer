interface Size {width:number;height:number}
interface Point {x:number;y:number}
export type Box=Point&Size

// Keep the anchor fixed. Prefer a shorter label at the point over a long leader line.
// When every nearby slot is occupied, the lower priority label waits for zoom or pan.
export function placeLabel(point:Point,screen:Size,sizes:Size[],used:Box[]){
  const {x,y}=point
  if(x<0||y<0||x>screen.width||y>screen.height)return
  const gap=7
  for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0],[-1,-1],[1,-1],[-1,1],[1,1],[0,-2],[0,2]] as const){
    for(const [index,{width,height}] of sizes.entries()){
      if(!width||!height||width>screen.width-gap*2||height>screen.height-gap*2)continue
      const left=Math.round(Math.max(gap,Math.min(screen.width-width-gap,x-width/2+dx*(width/2+gap))))
      const top=Math.round(Math.max(gap,Math.min(screen.height-height-gap,y-height/2+dy*(height/2+gap))))
      if(used.some(b=>left<b.x+b.width+gap&&left+width+gap>b.x&&top<b.y+b.height+gap&&top+height+gap>b.y))continue
      const box={x:left,y:top,width,height}
      const ax=Math.max(8,Math.min(width-8,x-left)),ay=Math.max(8,Math.min(height-8,y-top))
      return {box,index,ax,ay}
    }
  }
}
