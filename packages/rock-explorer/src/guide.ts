import type { RefObject } from 'react'
import type { Item, PageData } from './records'
import { printedMembers, printedPhoto, type Slide } from './album.ts'

export type GuideActions = {
  jump: RefObject<((id:string)=>boolean) | null>
  highlight: (id?:string)=>void
  locate: (item:Item)=>void
}

// Use the same authorized catalogue query on every page, including offline.
// A changed revision must never splice two different sector inventories.
export async function readSector(path:string, read:(url:string)=>Promise<PageData>) {
  const page=await read(path)
  const items=page.items.slice()
  const seen=new Set(items.map(item=>item.id))
  while(items.length<page.total){
    const query=new URLSearchParams(path.split('?')[1])
    query.set('offset',String(items.length))
    const next=await read(path.split('?')[0]+'?'+query)
    if(next.revision!==page.revision || next.total!==page.total || next.offset!==items.length ||
      !next.items.length || next.items.some(row=>seen.has(row.id)))throw Error('Sector inventory changed')
    for(const row of next.items){seen.add(row.id);items.push(row)}
  }
  return {...page,items}
}

export function depicted(item:Item, image:Slide):string[] {
  if(image.publication)return image.publication.routes.map(r=>r.climbId)
  if(printedPhoto(image))return printedMembers(item,image)
  // Never infer membership or numbering from filenames, ordering, or nearby climbs.
  if(image.kind==='SOURCE_MAP'||image.crop||image.frame)return []
  const links=item.view?.media?.filter(m=>m.id===image.id&&m.sha256===image.sha256)
  return links?.length===1 ? [...new Set(links[0].problemIds??[])] : []
}

// Some legacy imports have no explicit duplicate list. Compare only loaded
// images, in memory. An inconclusive comparison keeps both views available.
export type PhotoSample={aspect:number; pixels:Uint8ClampedArray}
export function sameView(a:PhotoSample,b:PhotoSample) {
  const x=a.pixels,y=b.pixels,n=x.length
  if(!n || n!==y.length || Math.abs(a.aspect/b.aspect-1)>.02)return false
  let sumX=0,sumY=0,xx=0,yy=0,xy=0,delta=0
  for(let i=0;i<n;i++){
    sumX+=x[i];sumY+=y[i]
    xx+=x[i]*x[i];yy+=y[i]*y[i];xy+=x[i]*y[i]
    delta+=Math.abs(x[i]-y[i])
  }
  const vx=xx-sumX*sumX/n,vy=yy-sumY*sumY/n
  // Require texture, matching brightness and strongly correlated detail.
  return Math.min(vx,vy)>100*n && delta<8*n && xy-sumX*sumY/n>.94*Math.sqrt(vx*vy)
}
