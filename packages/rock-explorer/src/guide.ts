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
  if(image.documentaryPhoto)return []
  if(image.layer)return image.layer.map(l=>l.climbId)
  if(image.publication)return image.publication.routes.map(r=>r.climbId)
  if(printedPhoto(image))return printedMembers(item,image)
  // Never infer membership or numbering from filenames, ordering, or nearby climbs.
  if(image.kind==='SOURCE_MAP'||image.crop||image.frame)return []
  const links=item.view?.media?.filter(m=>m.id===image.id&&m.sha256===image.sha256)
  return links?.length===1 ? [...new Set(links[0].problemIds??[])] : []
}

// Older records may mark the single unlabelled background as ORIGINAL.
// Keep any separately bound angle and any independently sourced photo.
export function groupOriginal(item:Item,slides:Slide[]):Slide[] {
  if(item.kind!=='BOULDER'||slides.length!==2)return slides
  const guide=slides.find(m=>printedPhoto(m)&&printedMembers(item,m).length)
  const original=slides.find(m=>m.kind==='PHOTO'&&m.imageView?.role==='ORIGINAL'&&!m.documentaryPhoto&&!m.publication)
  if(!guide||!original||item.details.uploadedPhotos?.some(u=>u.id===original.id&&u.sha256===original.sha256))return slides
  const ids=printedMembers(item,guide)
  const linked=depicted(item,original)
  if(!linked.length && original.preparation?.outcome!=='ALREADY_CLEAN')return slides
  if(linked.length && (linked.length!==ids.length||linked.some(id=>!ids.includes(id))))return slides
  return [guide]
}
