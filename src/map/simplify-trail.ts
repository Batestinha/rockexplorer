// Simplify display coordinates only. Stored and editable lines remain exact;
// endpoints and loop closure are retained, with no grid or cell approximation.
export function simplifyTrail(points:[number,number][],zoom:number):[number,number][]{
  if(points.length<3)return points;
  const tolerance=360/(512*2**Math.min(22,Math.max(0,zoom))),squared=tolerance*tolerance;
  let work=0;
  const keep=new Set([0,points.length-1]),pending:[[number,number]]|[number,number][]=[[0,points.length-1]];
  while(pending.length){const [start,end]=pending.pop()!,a=points[start]!,b=points[end]!,dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
    let maximum=squared,index=-1;
    for(let i=start+1;i<end;i++){if(++work>points.length*64)return points;const point=points[i]!,t=length?Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/length)):0;
      const distance=(point[0]-a[0]-t*dx)**2+(point[1]-a[1]-t*dy)**2;
      if(distance>maximum){maximum=distance;index=i;}}
    if(index>=0){keep.add(index);pending.push([start,index],[index,end]);}
  }
  if(points[0]![0]===points.at(-1)![0]&&points[0]![1]===points.at(-1)![1]&&keep.size<4){keep.add(Math.floor((points.length-1)/3));keep.add(Math.floor(2*(points.length-1)/3));}
  return [...keep].sort((a,b)=>a-b).map(i=>points[i]!);
}
