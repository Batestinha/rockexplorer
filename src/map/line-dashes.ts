type Point=readonly number[];
/** Native renderers without dash materials get bounded visible pieces of the
 * original line. Every bend within a visible interval is retained; gaps never
 * create a shortcut across bends. Geometry used for picking/export is unchanged. */
export function lineDashFragments(coordinates:readonly Point[],pattern:readonly number[],unitMetres=3,maximum=48):number[][][]{
  if(coordinates.length<2)return [];
  if(!Number.isInteger(maximum)||maximum<1||maximum>256||!Number.isFinite(unitMetres)||unitMetres<=0||
    !pattern.length||pattern.length%2!==0||pattern.some(n=>!Number.isFinite(n)||n<0)||!pattern.some(n=>n>0))throw Error('Invalid line dash budget');
  if(pattern.every((n,i)=>i%2===0||n===0))return [coordinates.map(p=>[p[0]!,p[1]!])];
  const distance=[0];
  for(let i=1;i<coordinates.length;i++){
    const a=coordinates[i-1]!,b=coordinates[i]!;
    if(![a[0],a[1],b[0],b[1]].every(n=>typeof n==='number'&&Number.isFinite(n)))return [];
    const lat=(b[1]!-a[1]!)*Math.PI/180,lon=(((b[0]!-a[0]!+540)%360)-180)*Math.PI/180;
    const h=Math.sin(lat/2)**2+Math.cos(a[1]!*Math.PI/180)*Math.cos(b[1]!*Math.PI/180)*Math.sin(lon/2)**2;
    distance.push(distance.at(-1)!+12742000*Math.asin(Math.sqrt(Math.min(1,h))));
  }
  const total=distance.at(-1)!;if(total===0)return [];
  const runs=pattern.filter((n,i)=>i%2===0&&n>0).length;
  if(maximum<runs)throw Error('Line dash budget must fit a complete pattern');
  const cycles=Math.max(1,Math.floor(maximum/runs)),period=pattern.reduce((a,b)=>a+b,0);
  const scale=Math.max(unitMetres,total/(cycles*period));
  const at=(d:number)=>{
    let low=0,high=distance.length-1;
    while(low<high){const mid=Math.ceil((low+high)/2);if(distance[mid]!<=d)low=mid;else high=mid-1;}
    const a=coordinates[low]!;
    if(low===coordinates.length-1||distance[low]===d)return {index:low,point:[a[0]!,a[1]!]};
    const b=coordinates[low+1]!,f=(d-distance[low]!)/(distance[low+1]!-distance[low]!);
    return {index:low,point:[a[0]!+f*((b[0]!-a[0]!+540)%360-180),a[1]!+f*(b[1]!-a[1]!)]};
  };
  const pieces:number[][][]=[];
  for(let start=0;start<total&&pieces.length<maximum;){
    for(let i=0;i<pattern.length&&start<total&&pieces.length<maximum;i++){
      const end=Math.min(total,start+pattern[i]!*scale);
      if(i%2===0&&end>start){const a=at(start),b=at(end),points=[a.point];
        for(let j=a.index+1;j<=b.index;j++)if(distance[j]!>start&&distance[j]!<end)points.push([coordinates[j]![0]!,coordinates[j]![1]!]);
        points.push(b.point);pieces.push(points);
      }
      start=end;
    }
  }
  return pieces;
}
