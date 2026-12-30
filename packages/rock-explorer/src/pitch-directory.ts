import type { Entry, Item } from './records'

export type PitchLink = { pitch:Item; owner:Item; suffix:string; rank?:number }

/** Native pitches and routes can have the same physical parent. A sequence
 * may include shared pitches, so membership never establishes ownership. */
export function pitchDirectory(rock:string, rows:readonly Item[]) {
  const links=new Map<string,PitchLink>()
  const readable=(row:Item)=>row.parentId===rock && row.lifecycle!=='ARCHIVED' && !row.details.routeHistory &&
    (!row.details.climb?.rockId || row.details.climb.rockId===rock)
  const routes=new Map(rows.filter(r=>r.kind==='ROUTE' && readable(r)).map(r=>[r.id,r]))
  const names=new Map<string,string[]>()
  for(const r of routes.values()){
    const ids=names.get(r.name)??[]
    ids.push(r.id)
    names.set(r.name,ids)
  }
  for(const p of rows){
    if(p.kind!=='PITCH' || !readable(p))continue
    const id=p.details.climb?.routeId
    const owner=id && routes.get(id)
    if(!owner || (p.verification??p.details.verification)?.unverified.some(m=>m.field==='climb'&&(!m.key||m.key==='routeId')))continue
    const others=names.get(owner.name)!.filter(other=>other!==owner.id)
    let n=8
    while(n<owner.id.length && others.some(other=>other.startsWith(owner.id.slice(0,n))))n++
    const order=owner.details.route?.pitchIds??[]
    const rank=order.indexOf(p.id)
    links.set(p.id,{pitch:p,owner,suffix:others.length?' · '+owner.id.slice(0,n):'',
      ...(rank>=0 && order.lastIndexOf(p.id)===rank?{rank}:{})})
  }
  return links
}

/** Preserve every readable child. Never infer a missing pitch, label or rank. */
export function formationPitches(entries:readonly Entry[],routes:readonly Entry[],links:Map<string,PitchLink>){
  const indices=new Map(routes.map((r,i)=>[r.id,i]))
  const key=(entry:Entry)=>{
    const link=links.get(entry.id)
    return [link ? indices.get(link.owner.id)??Infinity : Infinity, link?.rank??Infinity] as const
  }
  return entries.filter(e=>e.kind==='PITCH').sort((a,b)=>{
    const [x,i]=key(a),[y,j]=key(b)
    return x===y ? (i===j ? 0 : i-j) : x-y
  })
}
