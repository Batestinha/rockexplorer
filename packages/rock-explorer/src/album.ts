import type { Item, ArtworkPurpose, MapPresentation, Media, OriginalFrame, GuideLine } from './records'

type Point = [number, number]
export interface Panel { x: number; y: number; width: number; height: number }
export interface Sheet { width: number; height: number; panels: Panel[] }
type Comparison = NonNullable<NonNullable<Item['details']['ownerTraces']>[number]['equivalents']>[number]
export type Slide = Media & {
  artworkPurpose?:ArtworkPurpose
  segmentFrame?:import('./records').SegmentFrame
  mapDisplay?: {finding:string;preferred:boolean;folio?:number;verifiedRendition?:boolean}
  compared?:Comparison[]; sourceRender?:string; originals?:Array<{photo:Media;climbIds:string[];labels:string[]}>; originalPhoto?: Media; background?: Media; layer?: GuideLine[]; reviewed?:boolean; size?: Point; replaces?:string[]; frame?: OriginalFrame; beforeCleanup?: boolean; crop?: Panel; inspect?: boolean; cleaned?: boolean; rock?: string | null; pages?: number[] }

const hash = (value?: string | null) => !!value && /^[a-f0-9]{64}$/i.test(value)
// The owner attaches the exact catalogue verdict to promoted renders, even
// when the background itself lives on a child outside this response.
function verified(p: Media['preparation'], sha?: string | null) {
  return !!p && p.schemaVersion === 1 && p.owner === 'ROCKINGEST' && p.recipe === 'topo-cleanup-v1'
    && !!p.verificationId && hash(sha) && p.outputSha256 === sha && hash(p.originalSha256)
    && (p.outcome === 'CLEANED' || p.outcome === 'ALREADY_CLEAN')
}

function prepared(m: Media) {
  return m.kind === 'PHOTO' && m.provider === 'CATALOG' && !m.documentaryPhoto && !m.publication
    && verified(m.preparation,m.sha256) && (!m.imageView || m.imageView.originalSha256===m.preparation!.originalSha256)
}

// Older saved lists can omit the citation that is present in the full view.
// Use both keys. A matching filename or a missing legend proves no role.
function cited(item:Item):Item {
  const citations=item.view?.media??item.details.documentaryPhotos??[]
  const proofs=new Map(citations.filter(m=>m.documentaryPhoto).map(m=>[m.id,m]))
  const media=proofs.size?item.media.map(m=>{
    const ref=proofs.get(m.id)
    return ref&&ref.sha256===m.sha256 ? {...m,documentaryPhoto:ref.documentaryPhoto} : m
  }):item.media
  // A stale saved render may still point at an explicitly classified original.
  const excluded=new Set(media.filter(m=>m.documentaryPhoto&&m.sha256&&m.id==='guide-photo:'+m.sha256).map(m=>m.sha256!))
  if(!excluded.size)return proofs.size?{...item,media}:item
  return {...item,media:media.filter(m=>m.documentaryPhoto||![m.sha256,m.publication?.photoSha256,m.publication?.originalSha256,
    m.imageView?.originalSha256,m.preparation?.originalSha256].some(h=>h&&excluded.has(h)))}
}
function eligible(m: Media) {
  // A signed gallery's assets are inputs, even after its decision goes stale.
  if (m.status !== 'READY' || !hash(m.sha256) || m.id.startsWith('guide-frame:')) return false
  const p = m.publication
  if (!p) return m.kind !== 'TOPO'
  return m.kind === 'TOPO' && p.imageSha256 === m.sha256 && p.revisionId === m.revisionId
    && verified(m.preparation,p.photoSha256) && m.preparation!.verificationId === p.preparationEvidenceId
    && m.preparation!.originalSha256 === p.originalSha256 && completeRender(m,[])
}

export const guidePlace = (item: Item) => ['SECTOR','AREA','REGION'].includes(item.kind)

type MapView = Slide & { catalogueCrop?: Slide }

function pageCrop(c?: number[] | null) {
  if(!Array.isArray(c)||c.length!==4||!c.every(Number.isFinite))return false
  const [x,y,w,h]=c
  return x>=0&&y>=0&&w>0&&h>0&&x+w<=1+1e-9&&y+h<=1+1e-9
}

// A signed display decision never modifies a citation. Short list projections
// may omit view.media, while detail and saved views can verify it directly.
function citationKey(value:unknown):string{
  if(!value||typeof value!=='object')return JSON.stringify(value)
  if(Array.isArray(value))return '['+value.map(citationKey).join(',')+']'
  return JSON.stringify(Object.entries(value).sort(([a],[b])=>a<b?-1:1).map(([k,v])=>[k,citationKey(v)]))
}

function presentations(item:Item){
  const active=new Map<string,MapPresentation>()
  const decisions=item.details.mapPresentations
  if(!Array.isArray(decisions))return active
  for(const d of decisions){
    if(!d?.display||d.recordId!==item.id||!Number.isSafeInteger(d.revision)||d.revision<1||
      item.revision===undefined||!Number.isSafeInteger(item.revision)||d.revision>item.revision||!/^[a-f0-9]{64}$/.test(d.finding)||
      !Array.isArray(d.references)||!d.references.length||!Array.isArray(d.display.folios)||
      decisions.filter(x=>x?.mapId===d.mapId).length!==1)continue
    const native=item.view?.media?.filter(m=>m.kind==='SOURCE_MAP'&&m.source?.mapId===d.mapId)
    if(native&&native.length!==d.references.length)continue
    if(d.references.every(ref=>{
      if(!ref?.source||ref.source.mapId!==d.mapId||!ref.assetId||!hash(ref.hash))return false
      const matches=(m:Partial<Omit<Media,'kind'>>&{kind?:string})=>m.kind==='SOURCE_MAP'&&m.status==='READY'&&
        m.id===ref.id&&m.assetId===ref.assetId&&m.sha256===ref.hash&&citationKey(m.source)===citationKey(ref.source)
      return item.media.some(matches)&&(!native||native.some(m=>matches(m)&&m.revision===ref.revision))
    }))active.set(d.mapId,d)
  }
  return active
}

function displayed(m:Slide,d?:MapPresentation):Slide{
  const s=m.source
  if(!s||!d||!d.references.some(r=>r.id===m.id))return m
  const page=d.references.find(r=>r.source.role==='PAGE'&&r.source.page===s.page)
  const folio=d.display.folios.find(f=>f.pageId===page?.id)?.printedPage
  return {...m,mapDisplay:{finding:d.finding,preferred:m.id===d.display.preferredFigure,
    ...(folio&&!s.printedPage?{folio}:{})}}
}

// The owner permits one FIGURE per map. RockDB can additionally project a
// catalogue crop from the PAGE without changing view.media. Match the role,
// never the picture or approximate bounds. Keep both renditions accessible.
function groupCatalogueCrops(item: Item, views: Slide[]): MapView[] {
  const decisions=presentations(item)
  views=views.map(m=>displayed(m,decisions.get(m.source?.mapId??'')))
  const native=item.view?.media??[...decisions.values()].flatMap(d=>
    d.references.map(ref=>({...ref,kind:'SOURCE_MAP',sha256:ref.hash,status:'READY'})))
  if(!native.length)return views
  const groups=new Map<string,Slide[]>()
  for(const view of views){
    const key=view.source?.mapId
    if(!key)continue
    const group=groups.get(key)??[]
    group.push(view)
    groups.set(key,group)
  }
  const variants=new Map<Slide,Slide>()
  const grouped=new Set<Slide>()
  for(const [key,group] of groups){
    if(group.length!==3)continue
    const page=group.find(m=>m.source?.role==='PAGE'&&m.source.crop===null)
    const source=page?.source
    if(!page||!source?.sourceId||!source.sourceDocumentId||!source.page||source.page<1||
       !Number.isSafeInteger(source.page)||source.order===undefined||source.order<0||!Number.isSafeInteger(source.order))continue
    const matches=(s:Media['source'])=>!!s&&s.sourceId===source.sourceId&&
      s.sourceDocumentId===source.sourceDocumentId&&s.page===source.page&&s.order===source.order&&
      s.purpose===source.purpose&&!s.joinedPages&&!s.web
    if(group.some(m=>m.pages||!matches(m.source)))continue
    const figures=group.filter(m=>m.source?.role==='FIGURE'&&pageCrop(m.source.crop))
    if(figures.length!==2)continue
    // The catalogue projection finds its input by digest. A shared scan
    // alone cannot establish which map the alternate was prepared for.
    if(native.filter(m=>m.kind==='SOURCE_MAP'&&m.sha256===page.sha256).length!==1)continue
    const members=native.filter(m=>m.kind==='SOURCE_MAP'&&m.source?.mapId===key)
    const verified=(m:Slide)=>members.some(v=>v.status==='READY'&&v.id===m.id&&v.sha256===m.sha256&&
      (v.assetId===undefined||v.assetId===m.assetId)&&matches(v.source)&&
      v.source?.role===m.source?.role&&v.source?.printedPage===m.source?.printedPage&&
      JSON.stringify(v.source?.crop)===JSON.stringify(m.source?.crop))
    if(members.length!==2||!verified(page))continue
    const figure=figures.find(verified)
    const crop=figures.find(m=>m.provider==='CATALOG'&&m.assetId===m.id&&m.revisionId===null&&
      m.attribution===page.attribution&&m.source?.printedPage===source.printedPage&&!native.some(v=>v.id===m.id))
    if(!figure||!crop)continue
    if(source.printedPage&&figure.source?.printedPage&&source.printedPage!==figure.source.printedPage)continue
    const decision=decisions.get(key)
    const rendition=decision?.display.rendition
    // An explicit choice without a rendition leaves other figures separate.
    if(!rendition&&(!item.view?.media||decision))continue
    if(rendition){
      // A stale crop cannot inherit the resident's decision, even if it
      // occupies the same catalogue role. Leave it independently accessible.
      if(decision.display.preferredFigure!==figure.id||rendition.pageId!==page.id||
        rendition.assetId!==crop.assetId||rendition.hash!==crop.sha256||
        JSON.stringify(rendition.crop)!==JSON.stringify(crop.source?.crop))continue
      variants.set(figure,{...crop,...(figure.artworkPurpose?{artworkPurpose:figure.artworkPurpose}:{}),
        mapDisplay:{...page.mapDisplay!,verifiedRendition:true}})
    }else variants.set(figure,crop)
    grouped.add(crop)
  }
  return views.filter(m=>!grouped.has(m)).map(m=>{
    const catalogueCrop=variants.get(m)
    return catalogueCrop?{...m,catalogueCrop}:m
  })
}

// Join only on the owner's complete key. Never classify another occurrence
// of the same pixels, a derived crop or an earlier offline reference.
function mapReferences(item:Item):Slide[]{
  const refs=item.media.filter(m=>eligible(m)&&!m.documentaryPhoto&&m.kind==='SOURCE_MAP')
  const decisions=item.details.artworkPurposes
  if(!Array.isArray(decisions))return refs
  const current=new Map(refs.map(m=>[m.id,m]))
  const stale=new Set<string>()
  const byId=new Map<string,ArtworkPurpose>()
  for(const a of decisions){
    const m=current.get(a.id)
    if(!m||m.source?.mapId!==a.mapId||m.sha256!==a.hash||byId.has(a.id))stale.add(a.mapId)
    else byId.set(a.id,a.purpose)
  }
  return refs.map(m=>{
    const purpose=byId.get(m.id)
    return purpose&&m.source?.mapId&&!stale.has(m.source.mapId)?{...m,artworkPurpose:purpose}:m
  })
}

// The compact gallery can prefer a crop or a stitched spread. The map
// reader must also expose every signed view, including the input pages.
// Keep role and identity even when two references share identical bytes.
export function placeMapViews(item: Item): MapView[] {
  if (!guidePlace(item)) return []
  const owner=cited(item)
  const originals=mapReferences(owner)
  const views=guideAlbum(owner,[]).filter(m=>m.kind==='SOURCE_MAP')
  const shown=new Set(views.map(m=>m.id))
  const rest=originals.filter(m=>!shown.has(m.id)).sort((a,b)=>
    (a.source?.order??0)-(b.source?.order??0) || (a.source?.page??0)-(b.source?.page??0))
  return groupCatalogueCrops(owner,[...views,...rest])
}

export function photos(item: Item, failed = new Set<string>()): Slide[] {
  return guidePlace(item) ? guideAlbum(item, [], failed) : standardPhotos(item,failed)
}

// Rebuild the legend from the current authorized publication. Page crops carry
// only the precise climb and number bindings, never a cached name or grade.
export function guideAlbum(item: Item, rows: Item[], failed = new Set<string>()): Slide[] {
  item=cited(item)
  const available = new Map(item.media.filter(m=>eligible(m)&&!m.documentaryPhoto).map(m=>[m.sha256!,m]))
  // The same scan can support an inset and a second signed assembly.
  // Keep reference identities here, even when the image hashes are equal.
  const references=mapReferences(item)
  const classified=new Set(references.filter(m=>m.artworkPurpose).map(m=>m.source!.mapId))
  const decisions=presentations(item)
  const ownerFigure=(m:Media)=>m.source?.role==='FIGURE'&&
    (decisions.get(m.source.mapId??'')?.display.preferredFigure===m.id||!!m.source.joinedPages||!!item.view?.media?.some(v=>v.id===m.id&&v.sha256===m.sha256))
  const authored=new Set(references.filter(ownerFigure).map(m=>m.source!.mapId))
  const supplements=new Set<string>()
  for(const leaf of references){
    const link=/^guide-leaf:([^:]+):([^:]+)$/.exec(leaf.id)
    if(!link||leaf.source?.role!=='PAGE'||link[2]!==leaf.source.mapId||!authored.has(link[2]))continue
    if(!classified.has(link[1])&&references.some(m=>m.source?.mapId===link[1]&&m.source.role==='PAGE'&&
      m.source.page===leaf.source?.page&&m.sha256===leaf.sha256))supplements.add(link[1])
  }
  const visuals = item.details.guideVisuals ?? []
  const hidden = new Set(visuals.map(v=>v.sha))
  const joined = new Set<string>()
  const maps = new Map<string,Slide>()
  const panels: Slide[] = []
  const equivalents = new Map<string,string[]>()
  const covered = new Set<string>()
  const parents = new Map(rows.map(row=>[row.id,row.parentId]))
  const arranged = visuals.slice().sort((a,b)=>
    item.media.findIndex(m=>m.sha256===a.inputs[0])-item.media.findIndex(m=>m.sha256===b.inputs[0]) ||
    (a.kind==='panel' && b.kind==='panel' ? a.index-b.index : 0))
  for (const v of arranged) {
    const asset=available.get(v.sha), source=available.get(v.inputs[0])
    if (!source || !v.inputs.every(h=>available.has(h))) continue
    if (v.kind==='spread') {
      if (!asset || failed.has(v.sha) || source.kind!=='SOURCE_MAP') continue
      // Cached catalogue recipes can still match both scan hashes after
      // an owner has regrouped the pages or selected a joined original.
      if(v.maps.some(id=>classified.has(id)||authored.has(id)||supplements.has(id)||
        !references.some(m=>m.source?.mapId===id&&v.inputs.includes(m.sha256!)))||
        v.inputs.some(h=>references.some(m=>m.sha256===h&&(m.artworkPurpose||authored.has(m.source?.mapId)))))continue
      v.maps.forEach(id=>joined.add(id))
      maps.set(v.sha,{...asset,kind:'SOURCE_MAP',pages:v.pages,
        source:source.source ?? {page:v.pages[0]}})
      continue
    }
    const pub=source.publication
    if (!pub || pub.originalSha256!==v.original || pub.revisionId!==source.revisionId || pub.imageSha256!==source.sha256) continue
    for (const h of [v.inputs[0],v.original,pub.photoSha256]) if (h) hidden.add(h)
    if (!asset || failed.has(v.sha)) continue
    const routes=v.links.flatMap(link=>{
      const r=pub.routes.find(r=>r.climbId===link.id && r.number===link.number)
      return r ? [{...r,start:[link.x,link.y] as [number,number]}] : []
    })
    if (!routes.length || routes.length!==v.links.length) continue
    const rocks=new Set(routes.map(r=>parents.get(r.climbId)))
    v.duplicates?.forEach(h=>covered.add(h))
    equivalents.set(v.sha,v.duplicates ?? [])
    panels.push({...asset,kind:'TOPO',sourceRender:source.sha256!,replaces:[...(v.duplicates??[]),v.original,v.inputs[0]],rock:rocks.size===1 ? parents.get(routes[0].climbId) ?? null : null,
      publication:{...pub,imageSha256:v.sha,routes},...(source.presentation ? {presentation:source.presentation} : {})})
  }
  // One owner map can bind several full pages to a single joined figure.
  // Keep the originals in page order when the figure cannot be loaded.
  const originals=new Map<string,Slide[]>()
  for (const m of references) {
    if (failed.has(m.sha256!)) continue
    const id=m.source?.mapId ?? m.id
    if (joined.has(id)||supplements.has(id)||classified.has(id)&&!m.artworkPurpose) continue
    if (m.source?.role==='FIGURE'&&authored.has(id)&&!ownerFigure(m))continue
    if (m.source?.role==='PAGE' && m.source.mapId) {
      const pages=originals.get(id) ?? []
      pages.push(m)
      originals.set(id,pages)
    }
    if (!maps.has(id) || m.source?.role==='FIGURE') maps.set(id,m)
  }
  const frames: Slide[]=[]
  const seen=new Set<string>()
  function add(m: Slide) {
    // Several distinct views can belong to the same signed sheet.
    const key = m.segmentFrame ? JSON.stringify([m.rock,m.sha256,m.segmentFrame.version]) : m.artworkPurpose || m.documentaryPhoto ? m.id : m.layer ? JSON.stringify([m.sha256,m.background?.sha256,m.crop]) : m.sha256!
    if (!seen.has(key)) { frames.push(m); seen.add(key) }
  }
  const preferred=(m:Slide)=>Number(decisions.get(m.source?.mapId??'')?.display.preferredFigure===m.id)
  for (const [id,original] of [...maps].sort(([,a],[,b])=>preferred(b)-preferred(a)||(a.source?.order??0)-(b.source?.order??0))) {
    const m=displayed(original,decisions.get(id))
    const pages=originals.get(id)
    if (!pages || pages.length<2) { add(m); continue }
    pages.sort((a,b)=>a.source!.page!-b.source!.page!)
    if (m.source?.role!=='FIGURE') { pages.forEach(add); continue }
    const printed=pages.every(p=>p.source!.printedPage!==undefined)
    add({...m,pages:pages.map(p=>printed ? p.source!.printedPage! : p.source!.page!)})
  }
  const show=(m:Slide)=>!!m.segmentFrame||m.kind!=='SOURCE_MAP' && !hidden.has(m.sha256!) && !covered.has(m.sha256!)
    && !hidden.has(m.publication?.originalSha256 ?? m.imageView?.originalSha256 ?? '')
  for (const m of standardPhotos(item,failed).filter(m=>m.documentaryPhoto||show(m))) add(m)
  const byRock=new Map<string,Slide[]>()
  const local=new Map<string,Slide>()
  for (const row of rows) {
    if (row.parentId!==item.id || !['BOULDER','CLIFF'].includes(row.kind)) continue
    const slides=standardPhotos(row,failed).filter(m=>!m.documentaryPhoto).map(m=>({...m,rock:row.id}))
    for (const m of slides) if (m.publication && covered.has(m.sha256!)) local.set(m.sha256!,m)
    byRock.set(row.id,slides.filter(show))
  }
  const flush=(id:string)=>{
    byRock.get(id)?.forEach(add)
    byRock.delete(id)
  }
  panels.forEach((frame,i)=>{
    // A verified duplicate can carry the rock's local numbering. Move its
    // entire rendering and legend together, never just the visible digits.
    const matches=equivalents.get(frame.sha256!)?.map(h=>local.get(h))
      .filter((m): m is Slide=>!!m && m.rock===frame.rock && sameClimbs(frame,m)) ?? []
    add(matches.length===1 && !sameNumbering(frame,matches[0]) ? matches[0] : frame)
    if (frame.rock && panels[i+1]?.rock!==frame.rock) flush(frame.rock)
  })
  for (const key of byRock.keys()) flush(key)
  return distinctPanels(frames)
}

// A guide photo is the immutable annotated crop. Its labels are printed in
// the pixels and are independent of any editor's rendered topo numbering.
export function climbPlate(m:Media) {
  return m.id==='climb-plate:'+m.sha256 && hash(m.sha256) && m.provider==='CATALOG' &&
    m.kind==='PHOTO' && m.status==='READY' && !m.presentation && !m.publication &&
    !m.imageView && !m.preparation && !m.documentaryPhoto && !m.source && !m.revisionId
}

export function printedPhoto(m?:Media) {
  return !!m && m.kind==='PHOTO' && m.provider==='CATALOG' && m.status==='READY'
    && hash(m.sha256) && (m.id==='guide-photo:'+m.sha256 || m.id==='guide-plate:'+m.sha256) && !m.publication && !m.documentaryPhoto
    && !m.imageView && !m.preparation
}

// A source panel is an additional original. Its version identifies the
// entire signed association, even when a saved copy has the same JPEG.
function sourcePanel(image:Media) {
  return printedPhoto(image) && image.id==='guide-plate:'+image.sha256 &&
    /^web-panel:[a-f0-9]{64}$/u.test(image.revisionId??'')
}

export function printedMembers(holder: Item | undefined, image: Media) {
  if (!holder || (!climbPlate(image)&&!printedPhoto(image))) return []
  const links=holder.view?.media?.filter(m=>m.id===image.id && m.sha256===image.sha256)
  if(links?.length!==1)return []
  const [link]=links
  if(image.revisionId?.startsWith('web-panel:')||link.versionId?.startsWith('web-panel:')){
    if(!sourcePanel(image)||link.versionId!==image.revisionId||!image.assetId||link.assetId!==image.assetId||
      link.kind!=='PHOTO'||link.status!=='READY'||link.documentaryPhoto)return []
  }
  const ids=link.problemIds
  if(climbPlate(image)){
    return ids?.length===1&&ids[0]===holder.id&&['ROUTE','PROBLEM'].includes(holder.kind)&&
      !!image.assetId&&link.assetId===image.assetId&&link.status==='READY'&&link.kind==='PHOTO'&&
      !link.documentaryPhoto&&!link.versionId&&!link.source?ids:[]
  }
  return ids && ids.length<=64 && new Set(ids).size===ids.length ? ids : []
}

export function printedNumber(problem: Item | undefined, parent: string, image: Media, holder?: Item) {
  if (climbPlate(image) || !problem || !['PROBLEM','ROUTE'].includes(problem.kind) ||
      problem.details.verification?.unverified.some(m=>m.field==='printedLabel')) return
  const ids=printedMembers(problem,image)
  if (!ids.includes(problem.id)) return
  if (image.id==='guide-plate:'+image.sha256) {
    if (problem.kind!=='ROUTE' || problem.parentId!==parent || !holder) return
    const peers=printedMembers(holder,image)
    if (peers.length!==ids.length || !peers.every((id,i)=>id===ids[i])) return
    const mark=problem.view?.record?.printedLabel
    return mark && mark===mark.trim() && !/[\p{Cc}]/u.test(mark) ? mark : undefined
  }
  if (problem.parentId!==parent) {
    // A panorama can span sectors. Both authorized views must carry the
    // same ordered bindings, including the selected climb, for this photo.
    if (!holder || !['SECTOR','ROUTE','PROBLEM'].includes(holder.kind)) return
    if (holder.kind==='SECTOR' ? holder.id!==parent : holder.parentId!==parent || !ids.includes(holder.id)) return
    const peers=printedMembers(holder,image)
    if (peers.length!==ids.length || !peers.every((id,i)=>id===ids[i])) return
  }
  const label=problem.view?.record?.printedLabel
  return label && /^(?:[0-9]+[a-z'’′″]?|[a-zñ])$/iu.test(label) ? label : undefined
}

// A sibling's publication cannot stand in for the selected climb.
// Printed guide labels are bound by the owner, not inferred from filenames.
export function markedView(item: Item, image: Slide) {
  const holder = item.kind === 'BOULDER' || item.kind === 'CLIFF'
  const depicts = (ids: string[]) => holder ? ids.length > 0 : ids.includes(item.id)
  if (image.documentaryPhoto)return false
  if (image.segmentFrame) return holder||image.segmentFrame.routes.includes(item.id)||
    image.segmentFrame.segments.some(s=>s.bindings.some(b=>b.id===item.id))
  if (image.layer) return depicts(image.layer.map(l=>l.climbId))
  if (image.publication) return depicts(image.publication.routes.map(r => r.climbId))
  if (image.kind === 'GUIDE_DRAWING') {
    const link = item.view?.media?.find(m => m.id === image.id && m.sha256 === image.sha256)
    return depicts(link?.problemIds ?? [])
  }
  return depicts(printedMembers(item,image))
}

export function originalFallback(item: Item, slides: Slide[]) {
  if (!['BOULDER','CLIFF','PROBLEM','ROUTE','PITCH'].includes(item.kind)) return
  if(slides.some(m=>m.documentaryPhoto))return
  // An additional source panel must not displace an existing reader preview.
  if (slides.some(image => !sourcePanel(image) && markedView(item,image))) return
  const ref = item.details.originals?.find(ref => ref.raster)
  if (slides.some(image => image.frame || image.beforeCleanup) &&
    (ref?.section || item.kind === 'BOULDER' || item.kind === 'CLIFF')) return
  return ref
}

// Only a reviewed match can replace a crop. A full gallery image already
// carries its own printed marks, so never re-split it or reuse overlay positions.
export function fullFrames(item: Item, slides: Slide[], failed: Set<string>) {
  const sources = item.details.originals?.filter(ref => ref.frames)
  if (!sources?.length) return slides
  const seen = new Set<string>()
  const result: Slide[] = []
  for (const slide of slides) {
    const frame = slide.kind === 'PHOTO' && !item.details.uploadedPhotos?.some(u=>u.id===slide.id&&u.sha256===slide.sha256) && !slide.publication && !slide.documentaryPhoto && !printedPhoto(slide) && !climbPlate(slide)
      && sources.map(ref => ref.frames?.[slide.sha256!]).find(Boolean)
    if (!frame || failed.has(frame.raster)) result.push(slide)
    else if (!seen.has(frame.raster)) {
      result.push({...slide,frame,inspect:false,attribution:frame.title || slide.attribution})
      seen.add(frame.raster)
    }
  }
  return result
}

// Only switch the picture and its legend as a pair. A published revision
// may have been produced against older bindings for the very same photo.
function completeRender(m: Media, ids: string[]) {
  const p=m.publication
  if (!p?.routes.length) return false
  const actual=new Set(p.routes.map(route=>route.climbId))
  const exact=(expected:string[])=>expected.length===actual.size && new Set(expected).size===actual.size &&
    expected.every(id=>actual.has(id))
  if (actual.size!==p.routes.length || (ids.length && !exact(ids))) return false
  if (p.expectedClimbIds && !exact(p.expectedClimbIds)) return false
  return p.routes.every(r=>
    (r.labelDrawn===true || (!p.expectedClimbIds && r.labelDrawn===undefined)) &&
    ((Number.isInteger(r.inkPixels) && r.inkPixels!>0) || (!p.expectedClimbIds && r.inkPixels===undefined)))
}

export function pairedOriginal(slide: Slide | undefined): Slide | undefined {
  if (!slide?.originalPhoto||slide.documentaryPhoto||slide.originalPhoto.documentaryPhoto) return
  return {...slide.originalPhoto,beforeCleanup:true,
    ...(slide.crop?{crop:slide.crop,size:slide.size}:{}),...(slide.rock!==undefined?{rock:slide.rock}:{})}
}

// Carry only a reference across the drawer remount. The destination must
// independently supply the slide, its climb binding and any original.
export function topoKey(slide:Slide) {
  return JSON.stringify([slide.id,slide.sha256,slide.revisionId,slide.background?.sha256,slide.crop,
    slide.segmentFrame?.version,slide.segmentFrame?.assetId])
}

export type TopoChoice = {target:string;key:string;original?:string;segment?:string}

export function linkedTopo(item:Item, media:Slide[], choice?:TopoChoice) {
  if (!choice || choice.target!==item.id || !(item.kind==='ROUTE'||item.kind==='PITCH'&&choice.segment)) return
  const matches=media.filter(m=>topoKey(m)===choice.key && markedView(item,m) &&
    (!choice.segment || m.segmentFrame?.segments.some(s=>s.id===choice.segment &&
      s.bindings.some(b=>b.id===item.id && (b.id===b.routeId?'ROUTE':'PITCH')===item.kind))))
  if (matches.length!==1) return
  const slide=matches[0]
  if (choice.original) {
    const source=slide.originals
      ? slide.originals.find(v=>v.photo.sha256===choice.original && v.climbIds.includes(item.id))?.photo
      : slide.originalPhoto
    if (!source || source.sha256!==choice.original || source.documentaryPhoto) return
  }
  return {index:media.indexOf(slide),original:choice.original}
}

// These are verified rendered photographs, never guide sheets. Recheck
// the owner's exact pair on offline reads before selecting either version.
function originalPairs(item:Item) {
  const pairs=new Map<Media,Media>()
  for(const link of item.details.originalPhotoTopos??[]){
    const {documentId,photoId,revisionId,imageSha256,photoSha256}=link
    if(!hash(imageSha256)||!hash(photoSha256)||imageSha256===photoSha256)continue
    const current=(m:Media)=>m.provider==='ROCKDEV'&&m.status==='READY'&&!m.documentaryPhoto&&!m.preparation&&
      m.imageView?.id===photoId&&m.imageView.originalSha256===photoSha256
    const photo=item.media.find(m=>m.id===photoId&&m.kind==='PHOTO'&&m.sha256===photoSha256&&
      !m.publication&&m.imageView?.role==='ORIGINAL'&&current(m))
    const render=item.media.find(m=>m.id===documentId&&m.kind==='TOPO'&&m.sha256===imageSha256&&
      m.revisionId===revisionId&&m.imageView?.role==='PROCESSED'&&m.imageView.processing==='READY'&&current(m))
    const pub=render?.publication
    if(photo&&render&&pub&&pub.viewId===photoId&&pub.revisionId===revisionId&&pub.imageSha256===imageSha256&&
       pub.originalSha256===photoSha256&&pub.photoSha256===photoSha256&&pub.preparationEvidenceId===null&&
       pub.expectedClimbIds?.length&&completeRender(render,[]))pairs.set(render,photo)
  }
  return pairs
}

function exposure(item:Item,slide:Slide){
  return printedPhoto(slide)&&slide.assetId ? item.details.segmentFrames?.find(f=>
    f.source===slide.sha256&&f.origin===slide.id&&f.assetId===slide.assetId) : undefined
}

function standardPhotos(item: Item, failed: Set<string>): Slide[] {
  item=cited(item)
  const pairs=originalPairs(item)
  const ready = item.media.filter(m => (!m.id.startsWith('climb-plate:')||
    (climbPlate(m)&&printedMembers(item,m).length===1)) && (eligible(m)||pairs.has(m)) && !failed.has(m.sha256!))
  // The reader can explicitly pair alternate crops with a complete ordered set.
  // Never discard an independent viewpoint or suppress a fallback on failure.
  const sequence=new Map<string,number>(), redundant=new Set<string>()

  for(const ref of item.details.originals??[]){
    if(!ref.panels?.length || !ref.panels.every(sha=>ready.some(m=>
      m.sha256===sha && printedPhoto(m) && markedView(item,m))))continue
    for(const sha of ref.panels)sequence.set(sha,sequence.size)
    for(const sha of ref.duplicates??[])redundant.add(sha)
  }
  const order = new Map((item.details.mediaOrder ?? []).map((id, index) => [id, index]))
  const sourceOrder = new Map(item.media.map((m,i)=>[m.id,i]))
  const rank = (m: Media) => sequence.get(m.sha256!) ??
    (sequence.size + (order.get(m.id) ?? (order.size + sourceOrder.get(m.id)!)))
  const bindings = new Map(item.view?.media?.map(m => [m.id, m]))
  const views = new Map<string, Media[]>()
  const cleaned = new Map<string, string>()
  // The same bytes can also appear as a provider's ORIGINAL, including
  // when the prepared record is offline, failed or on another holder.
  for (const m of item.media) {
    if (prepared(m)) cleaned.set(m.sha256!, m.preparation!.originalSha256)
    if (m.publication && eligible(m)) cleaned.set(m.publication.photoSha256!,m.preparation!.originalSha256)
    if (m.imageView?.role==='CLEANED' && m.sha256 && hash(m.imageView.originalSha256))
      cleaned.set(m.sha256,m.imageView.originalSha256)
  }
  // A boulder may reference an absent background whose cleaned sheet is
  // published on a child problem. Keep the parent drawing for linkedSheet.
  const backgrounds=new Set(ready.filter(m=>m.kind==='PHOTO' && !m.documentaryPhoto && !m.publication).map(m=>m.sha256!))
  const separate: Slide[] = []
  for (const m of ready) {
    // Map figures and their source pages have independent identities, even
    // when an image is also referenced as the background for a topo.
    if (climbPlate(m) || m.id==='guide-plate:'+m.sha256 || m.kind === 'SOURCE_MAP' || m.kind === 'GUIDE_DRAWING' || m.documentaryPhoto) {
      separate.push(m)
      continue
    }
    if (m.imageView?.role === 'CLEANED' && !cleaned.has(m.sha256!)) continue
    const photo=m.publication?.photoSha256
    const base = m.publication?.originalSha256 ?? m.imageView?.originalSha256 ?? (photo && backgrounds.has(photo) ? photo : m.sha256!)
    const key = cleaned.get(m.publication?.photoSha256 ?? m.sha256!) ?? cleaned.get(base) ?? base
    const group = views.get(key) ?? []
    group.push(m)
    views.set(key, group)
  }

  const slides: Slide[] = []
  for (const [original, members] of views) {
    const clean = members.find(prepared)
    const originals=members.filter(m=>m.kind==='PHOTO' && !m.publication && m.sha256===original &&
      m.imageView?.role!=='CLEANED' && m.preparation?.outcome!=='CLEANED')
    const source=originals.find(printedPhoto) ?? originals[0]
    const ids=source ? printedMembers(item,source) : []
    const renders = members.filter(m => m.publication && completeRender(m,ids))
      .sort((a,b) => b.publication!.routes.length - a.publication!.routes.length || rank(a) - rank(b))
    const shown = new Set<string>()
    const distinct = new Set<string>()
    for (const render of renders) {
      if (distinct.has(render.sha256!)) continue
      const routes = render.publication!.routes
      if (routes.length && routes.every(r => shown.has(r.climbId))) continue
      routes.forEach(r => shown.add(r.climbId))
      distinct.add(render.sha256!)
      const upload=pairs.get(render)
      if(upload){
        slides.push({...render,originalPhoto:upload,inspect:false})
        continue
      }
      const paired=source && (render.publication!.originalSha256??render.publication!.photoSha256)===source.sha256
      const background=members.find(m=>prepared(m) && m.sha256===render.publication!.photoSha256 &&
        m.preparation!.verificationId===render.publication!.preparationEvidenceId)
      slides.push({ ...render, inspect: !printedPhoto(source), cleaned: Boolean(background),
        ...(paired && source.sha256!==render.publication!.photoSha256 ? {originalPhoto:source} : {}),
        ...(background ? {background} : {}) })
    }
    if (!renders.length) {
      // Without a replacement drawing the cleaned background erases the ink.
      // Resolve each frame independently, including photos in a sector carousel.
      if (source && clean && source.sha256 !== clean.sha256 && clean.preparation?.outcome !== 'ALREADY_CLEAN') {
        slides.push({...source,beforeCleanup:true})
        continue
      }
      const photo = source ?? (clean?.preparation?.outcome==='ALREADY_CLEAN' ? clean : undefined)
      if (!photo) continue
      const uploaded=item.details.uploadedPhotos?.some(u=>u.id===photo.id&&u.sha256===photo.sha256)
      slides.push({ ...photo, inspect: !uploaded && !printedPhoto(photo) && Boolean(clean || photo.provider === 'CATALOG' || photo.imageView) })
    }
  }
  // An illustration is temporary only for the climbs it actually depicts.
  const covered = new Set(slides.flatMap(m => m.publication?.routes.map(r => r.climbId) ?? []))
  for (const m of separate) {
    const binding = bindings.get(m.id)
    if (m.kind === 'GUIDE_DRAWING' && binding?.sha256 === m.sha256 && binding.problemIds?.length &&
        binding.problemIds.every(id => covered.has(id))) continue
    slides.push(m)
  }
  const priority = (m: Slide) => {
    if (sourcePanel(m)) return 7
    if (m.publication?.routes.some(r => r.climbId === item.id)) return cleaned.has(m.publication.photoSha256 ?? '') ? 0 : 1
    if (m.publication?.routes.length && markedView(item,m)) return 2
    if (markedView(item,m)) return 3
    if (m.beforeCleanup) return 4
    if (m.publication?.routes.length) return 5
    return 6
  }
  // A holder can inherit a child's entire cleaned background sheet (including
  // adjacent rocks). Its own individual topos already cover those climbs.
  const children = item.view?.children?.filter(c => c.kind === 'PROBLEM' || c.kind === 'ROUTE') ?? []
  const complete = children.length > 0 && children.every(c=>covered.has(c.id))
  const visible=slides.filter(m => {
    // Backgrounds used to arrive as independent RockDev originals. Only an
    // attested camera upload may appear as a standalone RockDev photo.
    if(m.kind==='PHOTO'&&m.provider==='ROCKDEV'&&!m.documentaryPhoto&&item.details.uploadedPhotos!==undefined)
      return item.details.uploadedPhotos.some(u=>u.id===m.id&&u.sha256===m.sha256)

    if (redundant.has(m.sha256!) && m.kind==='PHOTO' && !m.documentaryPhoto && !m.publication &&
      !m.beforeCleanup && !printedPhoto(m) && !climbPlate(m)) return false
    if (!complete || m.kind !== 'PHOTO' || !prepared(m) || m.documentaryPhoto) return true
    const binding = bindings.get(m.id)
    return !(binding?.sha256 === m.sha256 && binding.problemIds?.length && binding.problemIds.every(id=>covered.has(id)))
  })
    .sort((a,b) => priority(a) - priority(b) || rank(a) - rank(b))
  // Replace only the matching printed slide. Missing offline assets, stale
  // associations and failed backgrounds leave the original and its legend.
  const resolved=guideViews(item,visible,failed).map((slide):Slide=>{
    if(!printedPhoto(slide))return slide
    const segmentFrame=exposure(item,slide)
    if(segmentFrame)return {...slide,segmentFrame,originalPhoto:slide,
      inspect:false,size:segmentFrame.size,crop:{x:0,y:0,width:1,height:1}}
    const trace=item.details.ownerTraces?.find(t=>t.contract==='rockexplorer.trace.v2'&&
      t.origin===slide.id&&t.original===slide.sha256&&t.clean!==slide.sha256&&hash(t.clean))
    if(!trace||failed.has(trace.clean))return slide
    const background=item.media.find(m=>m.id==='guide-frame:'+trace.clean&&m.provider==='CATALOG'&&m.status==='READY'&&
      m.kind==='PHOTO'&&m.sha256===trace.clean&&m.revisionId===trace.version&&!m.documentaryPhoto)
    // Child formation summaries in a sector omit view.media. The owner
    // supplies the exact source membership with its validated proof.
    const members=!item.view&&trace.memberIds?trace.memberIds:printedMembers(item,slide)
    const ids=new Set(trace.lines.map(l=>l.climbId))
    const shared=trace.lines.every(l=>l.members?.length)
    const bound=shared?members.every(id=>ids.has(id)):
      members.length===trace.lines.length&&trace.lines.every((l,i)=>l.climbId===members[i])
    if(!background||!members.length||!bound||ids.size!==trace.lines.length||
      trace.lines.some(l=>l.points.length<2))return slide
    return {...slide,kind:'TOPO',revisionId:trace.version,compared:trace.equivalents,background,originalPhoto:slide,inspect:false,reviewed:true,
      layer:trace.lines,crop:{x:0,y:0,width:1,height:1},size:trace.size}
  })
  // A re-scan can have a different hash, crop and provider. Never merge
  // pictures on the basis of climb membership or similar names alone.
  const replaced=new Set<Slide>()
  for(const trace of item.details.ownerTraces??[]){
    if(trace.contract!=='rockexplorer.trace.v2'||!trace.equivalents?.length)continue
    const chosen=resolved.find(m=>m.id===trace.origin&&m.sha256===trace.original&&m.layer===trace.lines&&
      m.background?.sha256===trace.clean&&m.revisionId===trace.version)
    for(const same of trace.equivalents){
      if('origin' in same){
        const copy=resolved.find(m=>m.id===same.origin&&m.sha256===same.photo&&
          (printedPhoto(m)||printedPhoto(m.originalPhoto)))
        if(chosen&&copy&&!copy.segmentFrame&&copy!==chosen&&!replaced.has(chosen)){
          // When both reviewed copies are available, keep the first one
          // in the existing gallery order. Never remove the last usable view.
          replaced.add(copy.layer&&resolved.indexOf(copy)<resolved.indexOf(chosen)?chosen:copy)
        }
        continue
      }
      // Resolve an equivalent panel before requesting a multi-formation
      // render. A failed request has no pixels to split and would otherwise
      // expose its entire marked page beside the reviewed local view.
      const matches=(m:Slide)=>{
        const p=m.publication
        if(!p||m.sha256!==same.render||m.revisionId!==same.revision||p.revisionId!==same.revision||
          p.imageSha256!==same.render||p.originalSha256!==same.photo||p.photoSha256!==same.background||
          (m.layer&&m.originalPhoto?.sha256!==same.photo)||
          !trace.lines.every(l=>p.routes.some(r=>r.climbId===l.climbId)))return false
        if(p.routes.length===trace.lines.length)return true
        const local=['PROBLEM','ROUTE','PITCH'].includes(item.kind)?[item.id]:
          ['BOULDER','CLIFF'].includes(item.kind)?item.view?.children?.map(c=>c.id):undefined
        if(!local?.length)return false
        const relevant=p.routes.filter(r=>local.includes(r.climbId))
        return relevant.length>0&&relevant.every(r=>trace.lines.some(l=>l.climbId===r.climbId))
      }
      const previous=resolved.find(matches)
      const raw=resolved.find(m=>m.kind==='PHOTO'&&m.provider==='CATALOG'&&!m.documentaryPhoto&&
        m.sha256===same.photo&&m.id===same.asset&&m.imageView?.role==='ORIGINAL')
      if(chosen){
        if(previous)replaced.add(previous)
        if(raw&&failed.has(same.render)&&item.media.some(m=>eligible(m)&&matches(m)))replaced.add(raw)
      }else if(previous&&failed.has(trace.clean)&&previous.originalPhoto?.sha256===same.photo){
        const printed=resolved.find(m=>printedPhoto(m)&&m.id===trace.origin&&m.sha256===trace.original)
        if(printed&&!printed.segmentFrame)replaced.add(printed)
      }
    }
  }
  return selectedExposures(item,distinctPanels(resolved.filter(m=>!replaced.has(m))),failed)
}

// A signed direct pair stands on its own. The old drawing may be ineligible
// for public display. Never synthesize a publication, camera receipt or
// cleanup for that drawing. Older snapshots still use the bound sheet path.
function selectedExposures(item:Item,slides:Slide[],failed:Set<string>) {
  const selected:Slide[]=[],later:Slide[]=[]
  const framePhoto=(sha:string)=>item.media.find(m=>m.id==='guide-frame:'+sha&&hash(sha)&&m.sha256===sha&&
    m.kind==='PHOTO'&&m.provider==='CATALOG'&&m.status==='READY'&&!failed.has(sha)&&
    !m.documentaryPhoto&&!m.preparation&&!m.publication&&!m.imageView)
  for(const layer of item.details.guideLayers??[]){
    const ref=layer.selection
    if(!layer.direct||!ref||!hash(ref.basis)||!hash(layer.imageSha256)||!hash(layer.photoSha256)||
      !ref.sheetId||!layer.revisionId||layer.frames?.length!==1)continue
    const frame=layer.frames[0],ids=new Set(ref.members.map(m=>m.id))
    const holder=item.kind==='BOULDER'||item.kind==='CLIFF'
    if(holder?item.id!==ref.holderId:ref.holderId!==item.parentId||!ids.has(item.id))continue
    if(!ids.size||ref.members.length!==ids.size||ids.size!==frame.lines.length||ids.size!==layer.lines.length||
      !ref.members.every(({id,pinned,head},i)=>Number.isSafeInteger(pinned)&&Number.isSafeInteger(head)&&head>=pinned&&
        id===frame.lines[i].climbId&&layer.lines.some(l=>l.climbId===id&&l.label===frame.lines[i].label))||
      frame.lines.some(l=>l.originalSha256)||frame.clean===frame.original||
      !frame.size.every(n=>Number.isSafeInteger(n)&&n>0))continue
    const crop={x:0,y:0,width:1,height:1}
    const background=framePhoto(frame.clean),originalPhoto=framePhoto(frame.original)
    if(!background||!originalPhoto||!linesFor(frame.lines,layer.lines,crop))continue
    const bound=slides.find(m=>m.id===ref.sheetId&&m.sha256===layer.imageSha256&&m.revisionId===layer.revisionId&&
      m.background?.sha256===frame.clean&&m.originalPhoto?.sha256===frame.original)
    if(bound){
      if(!ref.ordered)selected.push(bound)
      continue
    }
    if(item.media.some(m=>m.id===ref.sheetId))continue
    const slide:Slide={...originalPhoto,kind:'TOPO',revisionId:layer.revisionId,originalPhoto,background,
      layer:frame.lines,reviewed:true,size:frame.size,crop}
    if(ref.ordered)later.push(slide)
    else selected.push(slide)
  }
  return [...selected,...slides.filter(m=>!selected.includes(m)),...later]
}

// Scanned photo tables have broad, light gutters and repeated textured cells.
// Work on a small preview only. The original, full-resolution pixels are shown.
export function photoPanels(pixels: Uint8ClampedArray, width: number, height: number, ink: string[] = []): Panel[] {
  if (Math.min(width,height) < 120) return []
  const light = (x: number,y: number) => {
    const i = (y*width+x)*4
    return Math.min(pixels[i],pixels[i+1],pixels[i+2]) >= 192
  }
  function spans(length: number, gutter: (i: number) => boolean) {
    const result: [number,number][] = []
    let start = 0
    for (let i=0; i<=length; i++) {
      if (i<length && !gutter(i)) continue
      if (i-start >= length*.1) result.push([start,i])
      start = i+1
    }
    return result
  }
  const columns = spans(width, x => {
    let count = 0
    for (let y=0;y<height;y++) if (light(x,y)) count++
    return count > height*.58
  })
  if (!columns.length || columns.length > 5) return []
  // The renderer may draw a route number across a light gutter. Follow
  // its ink for a few pixels without taking in a neighbouring caption.
  const colors = [...new Set(ink)].filter(c=>/^#[0-9a-f]{6}$/i.test(c)).map(c=>parseInt(c.slice(1),16))
  function painted(x: number, y: number) {
    const i = (y*width+x)*4
    return colors.some(rgb=>Math.abs(pixels[i]-(rgb>>16)) + Math.abs(pixels[i+1]-((rgb>>8)&255))
      + Math.abs(pixels[i+2]-(rgb&255)) < 110)
  }
  function fit(left: number, top: number, right: number, bottom: number) {
    if (colors.length) {
      function row(y: number) {
        for(let x=left;x<right;x++) if(painted(x,y)) return true
        return false
      }
      function column(x: number) {
        for(let y=top;y<bottom;y++) if(painted(x,y)) return true
        return false
      }
      const limit = Math.ceil(Math.min(right-left,bottom-top)*.035)
      const previous = panels.find(p=>Math.abs(p.x*width-left)<2 && p.y<top/height &&
        (p.y+p.height)*height>=top-1)
      if (previous) top = Math.max(top,Math.round((previous.y+previous.height)*height))
      if (row(bottom-1)) {
        const end = Math.min(height,bottom+limit)
        while(bottom<end && row(bottom)) bottom++
        bottom = Math.min(end,bottom+1)
      }
      if (column(right-1)) {
        const end = Math.min(width,right+limit)
        while(right<end && column(right)) right++
        right = Math.min(end,right+1)
      }
    }
    return {x:left/width,y:top/height,width:(right-left)/width,height:(bottom-top)/height}
  }
  const panels: Panel[] = []
  for (const [left,right] of columns) {
    const rows = spans(height, y => {
      let count = 0
      for (let x=left;x<right;x++) if (light(x,y)) count++
      return count > (right-left)*.68
    })
    for (const [top,bottom] of rows) {
      const w = right-left, h = bottom-top
      if (w/h < .4 || w/h > 3.2 || w < width*.18) continue
      // A caption or route list has large areas of flat paper. Require
      // substantial texture across the cell, not just ink along one edge.
      let textured = 0
      for (let row=0;row<4;row++) for (let col=0;col<4;col++) {
        let edges = 0, dark = 0, total = 0
        for (let y=top+Math.floor(h*row/4);y<top+h*(row+1)/4;y++) {
          for (let x=left+Math.floor(w*col/4)+1;x<left+w*(col+1)/4;x++) {
            const i = (y*width+x)*4+1
            if (Math.abs(pixels[i]-pixels[i-4]) > 12) edges++
            if (pixels[i]<145) dark++
            total++
          }
        }
        if (edges > total*.12 && dark > total*.2) textured++
      }
      if (textured >= 8) panels.push(fit(left,top,right,bottom))
    }
  }
  return panels.length >= 2 ? panels.sort((a,b) => Math.abs(a.y-b.y)<.02 ? a.x-b.x : a.y-b.y) : []
}

export function splitPhoto(item: Item, image: Slide, sheet: Sheet): Slide[] {
  if (!image.inspect) return [image]
  const {publication} = image
  const layer=publication&&boundLayer(item,image)
  // Direct coordinates belong exclusively to their staged clean frame.
  if(layer?.direct)return [image]
  const size:Point=[sheet.width,sheet.height]
  if(!sheet.panels.length){
    const crop={x:0,y:0,width:1,height:1}
    const lines=layer&&linesFor(layer.lines,publication.routes,crop)
    return lines?[{...image,layer:lines,size,crop}]:[image]
  }
  const contains = (box: Panel, [x,y]: Point) => x >= box.x && x <= box.x+box.width && y >= box.y && y <= box.y+box.height
  const climb = ['PROBLEM','ROUTE','PITCH'].includes(item.kind)
  const relevant = new Set([item.id,...(item.view?.children ?? []).map(c => c.id)])
  const views = new Set([image.sha256,image.imageView?.originalSha256])
  const drawings = item.details.climb?.drawings?.filter(d => views.has(d.photoSha256)) ?? []
  const slides: Slide[] = []
  for (const crop of sheet.panels) {
    if (publication) {
      const routes = publication.routes.filter(r => r.start && contains(crop,[r.start[0]/sheet.width,r.start[1]/sheet.height]))
      if (!routes.length || ((climb || relevant.size>1) && !routes.some(r=>relevant.has(r.climbId)))) continue
      const lines=layer&&linesFor(layer.lines,routes,crop)
      slides.push({...image,crop,publication:{...publication,routes},...(lines?{layer:lines,size}:{})})
    } else {
      if (drawings.length && !drawings.some(d=>d.points.some(p=>contains(crop,[p.x,p.y])))) continue
      slides.push({...image,crop})
    }
  }
  // Never attach a climb or a route number to a guessed panel.
  return slides.length ? slides : [image]
}


// Route numbers are local to a publication and may change between editions.
// Matching IDs establish coverage. The numbers must be compared separately.
export function sameClimbs(a: Slide, b: Slide) {
  const ids = new Set(a.publication?.routes.map(r=>r.climbId))
  const other = new Set(b.publication?.routes.map(r=>r.climbId))
  return ids.size > 0 && ids.size === other.size && [...ids].every(id=>other.has(id))
}

// Check the known local numbers before fetching and measuring a whole sheet.
export function coversNumbering(local: Slide, sheet: Slide) {
  const routes=local.publication?.routes
  if (!routes?.length || !sheet.publication) return false
  const numbers=new Map(sheet.publication.routes.map(r=>[r.climbId,r.number]))
  return routes.every(r=>numbers.get(r.climbId)===r.number)
}

export function sameNumbering(a: Slide, b: Slide) {
  return a.publication?.routes.length===b.publication?.routes.length && coversNumbering(a,b)
}

// A sector can supply a pre-cut panel, or the gallery can measure a
// sheet after loading it. Check again once the actual routes are known.
function distinctPanels(slides:Slide[]){
  const reviewed=slides.filter(m=>m.compared?.length&&m.layer?.length&&m.background)
  if(!reviewed.length)return slides
  return slides.filter(m=>{
    const p=m.publication
    if(!p||m.originalPhoto&&m.originalPhoto.sha256!==p.originalSha256)return true
    return !reviewed.some(view=>view.layer!.length===p.routes.length&&
      view.layer!.every(l=>p.routes.some(r=>r.climbId===l.climbId))&&
      view.compared!.some(pair=>'render' in pair&&pair.render===(m.sourceRender??m.sha256)&&
        pair.revision===p.revisionId&&pair.photo===p.originalSha256&&pair.background===p.photoSha256))
  })
}

export function preferPanels(slides: Slide[]) {
  slides=distinctPanels(slides)
  const panels = slides.filter(m=>m.cleaned && m.crop && m.publication)
  const local = slides.filter(m=>!m.cleaned && m.publication)
  const preferred = new Set(panels.filter(panel=>!local.some(m=>sameClimbs(m,panel) && !sameNumbering(m,panel))))
  return slides.filter(m=>panels.includes(m) ? preferred.has(m)
    : m.cleaned || !m.publication || !panels.some(panel=>preferred.has(panel) && sameNumbering(m,panel)))
}

// A boulder can own the separate topos while the cleaned publication belongs
// to a child problem. Look up only the current photo, using its bound sheet.
export function linkedSheet(item: Item, image?: Slide) {
  if (item.kind !== 'BOULDER' || image?.cleaned || image?.originalPhoto?.provider==='ROCKDEV' || !image?.publication?.routes.length) return
  const routes = image.publication.routes
  const sheet = item.media.find(m => {
    if (m.kind !== 'PHOTO' || m.status !== 'READY' || m.documentaryPhoto || !prepared(m)) return false
    const binding = item.view?.media?.find(v=>v.id===m.id && v.sha256===m.sha256)
    return routes.every(r => binding?.problemIds?.includes(r.climbId))
  })
  const id = routes[0].climbId
  if (sheet && item.view?.children?.some(c=>c.id === id)) return {id,sha256:sheet.sha256}
}

// Page keys are printed references, never world positions. Only accept the
// reviewed page citation on a numbered direct child of this sector.
export function guideKey(sector:Item, image:Slide, rows:Item[]) {
  const page=image.source?.printedPage
  if (image.artworkPurpose==='ROUTE_DIAGRAM'||sector.kind!=='SECTOR'||image.kind!=='SOURCE_MAP'||!page||image.pages) return []
  if (sector.media.filter(m=>m.kind==='SOURCE_MAP'&&m.source?.printedPage===page).length!==1) return []
  const found=new Map<number,Item[]>()
  for (const row of rows) {
    if(row.parentId!==sector.id||row.kind!=='BOULDER')continue
    const match=/^Guide map p\. ([1-9]\d*) · ([1-9]\d{0,3})\. /.exec(row.description)
    if(!match||Number(match[1])!==page||row.name!=='Boulder '+match[2])continue
    const n=Number(match[2])
    found.set(n,[...(found.get(n)??[]),row])
  }
  return [...found].sort(([a],[b])=>a-b).flatMap(([number,group])=>
    group.length===1?[{number,id:group[0].id,name:group[0].name}]:[])
}

function boundLayer(item:Item,slide:Slide){
  return slide.background && item.details.guideLayers?.find(l=>l.imageSha256===slide.sha256&&
    l.revisionId===slide.revisionId&&l.photoSha256===slide.background?.sha256)
}

// A reviewed crop and its guide tracings form one viewer entry. Keep the
// publication untouched so its receipt can always be verified independently.
function guideViews(item:Item,slides:Slide[],failed:Set<string>) {
  if(!item.details.guideLayers?.length)return slides
  const hidden=new Set<string>()
  const views=slides.flatMap((slide):Slide[]=>{
    const pub=slide.publication
    if(!pub)return [slide]
    // A verified upload pair has no prepared sheet. A signed direct frame
    // replaces that exact pair only, and can never fall through to a crop.
    const layer=slide.background?boundLayer(item,slide):item.details.guideLayers?.find(l=>
      l.direct&&l.frames?.length===1&&l.imageSha256===slide.sha256&&l.revisionId===slide.revisionId&&
      l.photoSha256===slide.originalPhoto?.sha256&&l.photoSha256===pub.photoSha256&&
      pub.preparationEvidenceId===null&&slide.originalPhoto?.id===pub.viewId)
    if(!layer)return [slide]
    const relevant=new Set([item.id,...(item.view?.children??[]).map(c=>c.id)])
    // The resident can replace the sheet's local panels as one edition.
    // Geometry belongs to the reviewed asset, never to the page underneath.
    if(layer.frames?.length){
      const lookup=(sha:string)=>item.media.find(m=>m.id==='guide-frame:'+sha&&m.sha256===sha&&
        hash(sha)&&m.kind==='PHOTO'&&m.provider==='CATALOG'&&m.status==='READY'&&!m.documentaryPhoto&&!m.publication)
      const frames:Slide[]=[]
      for(const frame of layer.frames){
        if(!frame.lines.some(l=>relevant.has(l.climbId)))continue
        const background=lookup(frame.clean),originalPhoto=lookup(frame.original)
        if(!background||!originalPhoto||frame.clean===frame.original||failed.has(frame.clean)||failed.has(frame.original)||
          !frame.size.every(n=>Number.isSafeInteger(n)&&n>0)){frames.length=0;break}
        const routes=frame.lines.flatMap(l=>pub.routes.filter(r=>r.climbId===l.climbId&&
          layer.lines.some(v=>v.climbId===l.climbId&&v.label===l.label)))
        const crop={x:0,y:0,width:1,height:1}
        const lines=linesFor(frame.lines,routes,crop)
        if(!lines||lines.length!==frame.lines.length){frames.length=0;break}
        // The printed guide may reuse a photograph with different ink per climb.
        // On a member page the owner has already selected that member's original.
        const variants:NonNullable<Slide['originals']>=[]
        const member=lines.find(l=>l.climbId===item.id)
        const target=member && (member.originalSha256??frame.original)
        for(const line of lines){
          const sha=line.originalSha256??frame.original
          if(target&&sha!==target)continue
          const photo=lookup(sha)
          if(!photo||sha===frame.clean||failed.has(sha)){variants.length=0;break}
          const group=variants.find(v=>v.photo.sha256===sha)
          if(group){group.climbIds.push(line.climbId);group.labels.push(line.label)}
          else variants.push({photo,climbIds:[line.climbId],labels:[line.label]})
        }
        if(!variants.length){frames.length=0;break}
        frames.push({...slide,inspect:false,reviewed:true,background,
          originalPhoto:member?variants[0]!.photo:originalPhoto,
          ...(lines.some(l=>l.originalSha256)?{originals:variants}:{}),
          attribution:background.attribution,crop,size:frame.size,layer:lines,publication:{...pub,routes}})
      }
      if(frames.length&&pub.routes.every(r=>!relevant.has(r.climbId)||
        frames.some(f=>f.layer!.some(l=>l.climbId===r.climbId))))return frames
    }
    if(!slide.background||layer.direct)return [slide]
    const signed=(layer.reviewed??[]).filter(p=>p.order.some(id=>relevant.has(id)))
    // A holder can have both signed and catalogue-only faces on the same sheet.
    // Use the signed order for its members and retain independent catalogue panels.
    const covered=new Set(signed.flatMap(p=>p.order))
    const catalogue=(item.details.guidePanels??[]).filter(p=>p.imageSha256===slide.sha256&&
      !p.links.some(l=>covered.has(l.id)))
    const panels=[...signed.map(p=>({...p,links:p.order.map(id=>({
      id,number:pub.routes.find(r=>r.climbId===id)?.number
    }))})),...catalogue]
    if(!panels.length)return [slide]
    const expected=pub.routes.filter(r=>relevant.has(r.climbId))
    const result:Slide[]=[]
    const replaced=new Set<string>()
    for(const panel of panels) {
      if(!panel.box||!panel.imageSize||!panel.links?.length)continue
      const [x,y,right,bottom]=panel.box,[w,h]=panel.imageSize
      if(!(x>=0&&y>=0&&right>x&&bottom>y&&right<=w&&bottom<=h&&Number.isFinite(w+h)))continue
      const routes=pub.routes.filter(r=>panel.links.some(l=>l.id===r.climbId&&l.number===r.number))
      if(!routes.some(r=>relevant.has(r.climbId))||routes.length!==panel.links.length)continue
      const crop={x:x/w,y:y/h,width:(right-x)/w,height:(bottom-y)/h}
      const lines=linesFor(layer.lines,routes,crop)
      if(!lines)continue
      if('order' in panel){
        if(!slide.originalPhoto)continue
        const ordered=panel.order.map(id=>lines.find(l=>l.climbId===id)!)
        if(ordered.some(l=>!l)||new Set(ordered).size!==ordered.length)continue
        const positioned=ordered.map(line=>{
          const placement=panel.placements?.[line.climbId]
          return placement?{...line,placement}:line
        })
        replaced.add(panel.legacy)
        result.push({...slide,inspect:false,reviewed:true,crop,size:[w,h],layer:positioned,
          publication:{...pub,routes:ordered.map(l=>routes.find(r=>r.climbId===l.climbId)!)}})
        continue
      }
      const aliases=(panel.duplicates??[]).flatMap(d=>layer.cropSources?.[d]??[])
      aliases.forEach(sha=>replaced.add(sha))
      result.push({...slide,inspect:false,crop,size:[w,h],layer:lines,publication:{...pub,routes}})
    }
    if(!result.length||!expected.every(r=>result.filter(s=>s.layer!.some(l=>l.climbId===r.climbId)).length===1))return [slide]
    replaced.forEach(h=>hidden.add(h))
    return result.sort((a,b)=>a.crop!.y-b.crop!.y||a.crop!.x-b.crop!.x)
  })
  // The reader can also hold a marked guide crop for the exact panel.
  // Keep independent angles and ambiguous sets of printed views.
  for(const guide of views.filter(printedPhoto)){
    if(guide.id==='guide-plate:'+guide.sha256||item.details.ownerTraces?.some(t=>t.original===guide.sha256))continue
    const ids=printedMembers(item,guide)
    if(!ids.length)continue
    const matches=views.filter(v=>v.layer&&v.originalPhoto&&v.layer.length===ids.length&&v.layer.every(l=>ids.includes(l.climbId)))
    const printed=views.filter(v=>printedPhoto(v)&&printedMembers(item,v).length===ids.length&&
      printedMembers(item,v).every(id=>ids.includes(id)))
    if(matches.length===1&&printed.length===1)hidden.add(guide.sha256!)
  }
  return views.filter(m=>climbPlate(m)||exposure(item,m)||m.id==='guide-plate:'+m.sha256||m.kind!=='PHOTO'||m.documentaryPhoto||!hidden.has(m.sha256!))
}

function linesFor(lines:GuideLine[],routes:{climbId:string}[],crop:Panel){
  const found=lines.filter(l=>routes.some(r=>r.climbId===l.climbId))
  if(found.length!==routes.length||new Set(found.map(l=>l.climbId)).size!==routes.length||
    new Set(found.map(l=>l.label)).size!==routes.length)return
  if(found.some(l=>!l.label||l.points.length<2||!l.points.every(({x,y})=>
    x>=crop.x&&x<=crop.x+crop.width&&y>=crop.y&&y<=crop.y+crop.height)))return
  return found
}
