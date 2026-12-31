import type { Slide } from './album'
import type { Item, Media } from './records'

// Older snapshots can lack the full PDF identity or the owner media list.
type Reference = Slide & { assetId?: string; source?: Media['source'] & {
  sourceId?: string; sourceDocumentId?: string
} }

export interface MapGroup {
  number: number
  mapId: string
  figure: Reference
  members: Reference[]
}

// A page belongs to its own mapId even when another map uses the same asset.
// The display order and numbering of the global picker stay independent.
export function mapGroups(item: Item, views: Reference[]) {
  const result=new Map<string,MapGroup>()
  const groups=new Map<string,Reference[]>()
  const native=item.view?.media&&new Map(item.view.media.map(m=>[m.id,m]))
  for(const view of views){
    const s=view.source
    if(!s?.mapId||!s.sourceId||!s.sourceDocumentId||!s.page||!Number.isSafeInteger(s.page)||s.page<1||
       (s.role!=='PAGE'&&s.role!=='FIGURE')||(view.pages&&!s.joinedPages))continue
    // Exclude catalogue additions and stale projections. The same bytes may
    // have had a different map assignment before a source revision.
    if(native){
      const owner:Partial<Pick<Reference,'sha256'|'source'>>|undefined=native.get(view.id)
      if(!owner||owner.sha256!==view.sha256)continue
      const original=owner.source
      if(original&&(original.mapId!==s.mapId||original.sourceId!==s.sourceId||
        original.sourceDocumentId!==s.sourceDocumentId||original.role!==s.role||original.page!==s.page||
        original.order!==s.order||JSON.stringify(original.joinedPages)!==JSON.stringify(s.joinedPages)))continue
    }
    const members=groups.get(s.mapId)??[]
    members.push(view)
    groups.set(s.mapId,members)
  }
  if(groups.size<2)return result
  let number=0
  for(const [mapId,refs] of groups){
    const figures=refs.filter(v=>v.source?.role==='FIGURE')
    if(figures.length!==1)continue
    const figure=figures[0],source=figure.source!
    const pages=source.joinedPages??[source.page!]
    if(!Array.isArray(pages)||!pages.length||pages[0]!==source.page||new Set(pages).size!==pages.length||
       refs.length!==pages.length+1)continue
    const originals=refs.filter(v=>v.source?.role==='PAGE').sort((a,b)=>a.source!.page!-b.source!.page!)
    if(originals.some(({source:s},i)=>!s||s.joinedPages||s.page!==pages[i]||
      s.sourceId!==source.sourceId||s.sourceDocumentId!==source.sourceDocumentId||s.order!==source.order))continue
    const group={number:++number,mapId,figure,members:[figure,...originals]}
    for(const member of group.members)result.set(member.id,group)
  }
  return result
}
