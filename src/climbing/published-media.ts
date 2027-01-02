import {z} from 'zod';
import {TopoPresentationSchema} from '../model.js';
import type {ClimbingRecord} from './model.js';
import {TopoPublicationV2Schema} from './topo-publication.js';
import {canOverlaySourcePhoto} from './topo-display.js';
import {fieldVerification} from './unverified.js';

type WorkOwner={climb?:Pick<NonNullable<ClimbingRecord['climb']>,'processing'>|undefined};
type LineView=Pick<ClimbingRecord['media'][number],'publication'|'preparation'|'imageView'|'sha256'>;
export function pendingSourceLine(record:WorkOwner|undefined,photo?:LineView){
  const identities=photo&&[photo.publication?.originalSha256,photo.publication?.photoSha256,photo.preparation?.originalSha256,
    photo.imageView?.originalSha256,photo.imageView?.role==='ORIGINAL'?photo.sha256:undefined].filter(Boolean);
  return record?.climb?.processing?.find(work=>work.element==='line'&&work.status==='PENDING'&&work.source&&
    (!photo||!identities?.length||!work.source.originalPhotoSha256||
      identities.includes(work.source.originalPhotoSha256)||identities.includes(work.source.projectedPhotoSha256)));
}

/** The owner binds renderer proof to the exact source cleanup and every expected
 * annotation. A failed promotion leaves originals available. Historical provider
 * snapshots stay retained; they do not acquire v2 proof through migration. */
type Asset=ClimbingRecord['media'][number];
type PublicationIndex={photos:Map<string,ClimbingRecord['media']>;required:Map<string,Set<string>>;
  originalDrawings:Map<Asset,Asset>;native:Map<string,ClimbingRecord['media']>;children:Map<string,ClimbingRecord[]>;documentary:Set<string>};
const indexes=new WeakMap<ReadonlyMap<string,ClimbingRecord>,PublicationIndex>();
// The provider proves which photo assets are direct uploads. Original-role
// guide crops also live in RockDev, so role and provider alone cannot decide.
export function publicationIndex(records:ReadonlyMap<string,ClimbingRecord>,originals?:ReadonlyMap<string,string>):PublicationIndex{
  const cached=indexes.get(records);if(cached)return cached;
  const photos=new Map<string,ClimbingRecord['media']>(),required=new Map<string,Set<string>>(),
    native=new Map<string,ClimbingRecord['media']>(),children=new Map<string,ClimbingRecord[]>(),documentary=new Set<string>();
  const originalDrawings=new Map<Asset,Asset>(),sources=new Set<string>();
  for(const r of records.values()){
    if(r.stage==='ARCHIVED')continue;
    if(r.parentId)children.set(r.parentId,[...children.get(r.parentId)??[],r]);
    for(const m of r.media)for(const id of m.publication?.expectedClimbIds??[])native.set(id,[...native.get(id)??[],m]);
    const uploads=new Map<string,Asset>();
    for(const m of r.media){
      if(m.kind==='PHOTO'&&m.provider==='ROCKDEV'&&m.status==='READY'&&m.id===m.assetId&&m.sha256&&
        m.imageView?.id===m.id&&m.imageView.role==='ORIGINAL'&&m.imageView.originalSha256===m.sha256&&
        !m.preparation&&!m.documentaryPhoto&&!m.source&&originals?.get(m.id)===m.sha256)uploads.set(m.id,m);
      if(m.kind==='PHOTO'&&m.provider==='CATALOG'&&m.sha256)sources.add(m.sha256);
      if(m.preparation){sources.add(m.preparation.originalSha256);sources.add(m.preparation.outputSha256);}
    }
    if(uploads.size)for(const t of r.media){
      const p=t.publication,v=t.imageView,photo=p&&uploads.get(p.viewId);
      if(p&&v&&photo&&t.provider==='ROCKDEV'&&t.kind==='TOPO'&&t.id===t.assetId&&t.status==='READY'&&!t.preparation&&
        photo.sha256===p.photoSha256&&p.originalSha256===p.photoSha256&&p.preparationEvidenceId===null&&
        v.id===p.viewId&&v.role==='PROCESSED'&&v.originalSha256===p.photoSha256&&v.processing==='READY'&&
        p.imageSha256!==p.photoSha256)originalDrawings.set(t,photo);
    }
    for(const photo of r.media)if(photo.provider==='CATALOG'&&photo.kind==='PHOTO'&&photo.sha256){
      if(photo.documentaryPhoto){documentary.add(photo.sha256);documentary.add(photo.documentaryPhoto.originalSha256);continue;}
      if(photo.status!=='READY'||!photo.preparation||!canOverlaySourcePhoto(photo)||
        (photo.imageView&&photo.imageView.originalSha256!==photo.preparation.originalSha256))continue;
      const list=photos.get(photo.sha256)??[];list.push(photo);photos.set(photo.sha256,list);}
    for(const drawing of r.climb?.drawings??[]){const ids=required.get(drawing.photoSha256)??new Set<string>();ids.add(r.id);required.set(drawing.photoSha256,ids);}
  }
  for(const t of originalDrawings.keys())if(sources.has(t.publication!.photoSha256))originalDrawings.delete(t);
  const value={photos,required,native,children,documentary,originalDrawings};indexes.set(records,value);return value;
}
export function publishedMedia(media:ClimbingRecord['media'],records:ReadonlyMap<string,ClimbingRecord>):ClimbingRecord['media']{
  if(!media.some(m=>m.kind==='TOPO'&&(m.provider==='ROCKDEV'||m.publication)))return media;
  const index=publicationIndex(records);
  return media.flatMap(m=>{
    if(m.kind!=='TOPO'||(m.provider!=='ROCKDEV'&&!m.publication))return [m];
    const parsed=TopoPublicationV2Schema.safeParse(m.publication);
    if(m.status!=='READY'||!parsed.success||parsed.data.imageSha256!==m.sha256||parsed.data.revisionId!==m.versionId)return [];
    const p=parsed.data;
    // Native snapshots initially identify the input itself as the original.
    // Only the catalogue can resolve that input to a verified source. Never
    // repair a conflicting explicit binding or borrow proof from another crop.
    if(index.documentary.has(p.photoSha256)||index.documentary.has(p.originalSha256))return [];
    const candidates=(index.photos.get(p.photoSha256)??[]).map(photo=>photo.preparation!).filter(proof=>
      !index.documentary.has(proof.originalSha256)&&
      (p.originalSha256===proof.originalSha256||(p.preparationEvidenceId===null&&p.originalSha256===p.photoSha256))&&
      (p.preparationEvidenceId===null||p.preparationEvidenceId===proof.verificationId));
    const clean=candidates[0];
    if(!clean&&!index.originalDrawings.has(m))return [];
    if(clean&&candidates.some(proof=>proof.originalSha256!==clean.originalSha256))return [];
    const required=[...index.required.get(p.photoSha256)??[]];
    if(required.some(id=>!p.expectedClimbIds.includes(id)))return [];
    if(p.routes.some(route=>{const r=records.get(route.climbId);return !r||r.kind!==route.kind||r.stage==='ARCHIVED'||pendingSourceLine(r,{...m,preparation:clean});}))return [];
    const publication=clean?{...p,originalSha256:clean.originalSha256,preparationEvidenceId:clean.verificationId}:p;
    const presentation=TopoPresentationSchema.parse({schemaVersion:2,photoId:p.viewId,documentId:m.id,revisionId:p.revisionId,sha256:p.imageSha256,
      routes:p.routes.map(route=>{const climb=records.get(route.climbId)!;return {problemId:route.climbId,climb:{id:route.climbId,kind:route.kind},
        number:route.number,color:route.color,labelDrawn:true,name:fieldVerification(climb,'name')?null:climb.name,
        grade:fieldVerification(climb,'grade')?null:climb.grade?.value??null};})});
    return [{...m,...(clean?{preparation:clean}:{}),publication,presentation,imageView:{id:p.viewId,role:'PROCESSED' as const,originalSha256:publication.originalSha256,processing:'READY' as const}}];
  });
}

export function mediaForRecord(record:ClimbingRecord,records:ReadonlyMap<string,ClimbingRecord>):ClimbingRecord['media']{
  const index=publicationIndex(records);
  const related=[...index.native.get(record.id)??[],...(record.climb?[record.climb.rockId,record.climb.routeId,record.climb.sectorId].flatMap(id=>id?records.get(id)?.media??[]:[]):[])];
  const topos=related.filter(m=>m.publication?.expectedClimbIds.includes(record.id));
  const photos=related.filter(m=>!m.id.startsWith('climb-plate:')&&!m.documentaryPhoto&&m.sha256&&
    topos.some(t=>[t.publication!.photoSha256,t.publication!.originalSha256].includes(m.sha256!)));
  // A legacy climb may lack a structural rock link. Its exact original is
  // still known from the same authorized provider snapshot as its drawing.
  for(const t of topos){
    const original=index.originalDrawings.get(t);
    if(original&&!photos.includes(original))photos.push(original);
  }
  // A listing plate is never inherited or given an implicit sibling link.
  const bound=(r:ClimbingRecord)=>r.media.flatMap(m=>{
    if(m.id.startsWith('climb-plate:')){
      return r.id===record.id&&['ROUTE','PROBLEM'].includes(r.kind)&&m.id==='climb-plate:'+m.sha256&&
        m.problemIds.length===1&&m.problemIds[0]===r.id?[m]:[];
    }
    return r.climb&&['PHOTO','TOPO'].includes(m.kind)&&!m.publication&&!m.documentaryPhoto&&m.id!=='guide-photo:'+m.sha256
      ?[{...m,problemIds:[...new Set([...m.problemIds,r.id])]}]:[m];
  });
  const children=index.children.get(record.id)?.filter(r=>r.climb)??[];
  const owned=[...bound(record),...children.flatMap(r=>bound(r).filter(m=>!m.documentaryPhoto))];
  // A verified guide sheet can be published on the sector. A rock only
  // inherits sheets whose exact prepared backgrounds its children own.
  if(record.kind==='BOULDER'||record.kind==='CLIFF'){
    const prepared=new Set(owned.filter(m=>m.kind==='PHOTO'&&m.status==='READY'&&m.preparation&&canOverlaySourcePhoto(m)).map(m=>m.sha256));
    for(const child of children)for(const m of index.native.get(child.id)??[])
      if(m.publication&&prepared.has(m.publication.photoSha256))topos.push(m);
  }
  // Guide drawings (2.7.0) sit on a rock, a sector or a climb and list the climbs they show: a climb sees the drawings of
  // its holders that list it, a rock those of its sector that list one of its climbs. Unknown ids are ignored.
  const climbIds=new Set([record.id,...(index.children.get(record.id)??[]).map(child=>child.id)]);
  const holders:ClimbingRecord[]=[];for(let id=record.parentId,depth=0;id&&depth<3;depth++){const holder=records.get(id);if(!holder)break;holders.push(holder);id=holder.parentId;}
  // A member sees the same authenticated gallery as its formation. These
  // inputs are private to the presentation until the signed decision resolves.
  const frames=holders.filter(h=>h.id===record.parentId).flatMap(h=>h.media.filter(m=>
    m.provider==='CATALOG'&&m.kind==='PHOTO'&&m.id==='guide-frame:'+m.sha256&&m.status==='READY'));
  // Only an explicit link can promote a holder's original into a climb gallery.
  const plates=record.climb?holders.filter(h=>h.stage!=='ARCHIVED'&&h.visibility==='PUBLIC'&&
    (h.id===record.climb!.sectorId||h.id===record.climb!.rockId)).flatMap(h=>h.media.filter(m=>m.kind==='PHOTO'&&m.status==='READY'&&
    m.provider==='CATALOG'&&(!m.visibility||m.visibility==='PUBLIC')&&!m.documentaryPhoto&&!m.preparation&&!m.publication&&!m.imageView&&
    (m.id==='guide-photo:'+m.sha256||m.id==='guide-plate:'+m.sha256)&&m.problemIds.includes(record.id))):[];
  const drawings=holders.flatMap(holder=>holder.media.filter(m=>m.kind==='GUIDE_DRAWING'&&m.status!=='ARCHIVED'&&m.problemIds.some(id=>climbIds.has(id))));
  const unique=new Map<string,ClimbingRecord['media'][number]>();
  for(const m of [...owned,...topos,...photos,...drawings,...plates,...frames]){if(m.kind==='SOURCE_MAP'&&!record.media.includes(m))continue;const old=unique.get(m.id);unique.set(m.id,old&&old!==m?{...m,problemIds:[...new Set([...old.problemIds,...m.problemIds])]}:m);}
  return publishedMedia([...unique.values()],records);
}

export function remainingClimbProcessing(record:ClimbingRecord,media:ClimbingRecord['media']=record.media,traced=false){
  const drawn=traced||media.some(m=>m.publication?.routes.some(route=>route.climbId===record.id));
  return (record.climb?.processing??[]).filter(work=>work.source||work.sourceAssessment||!(drawn&&['line','topo_render'].includes(work.element)));
}

// Keep publication ordinals immutable. A display layer is tied to both
// the accepted revision and its prepared pixels. A crop can reuse a guide
// number from another rock on the same sheet.
const pixel=z.number().int().nonnegative();
// Fractions of the reviewed crop, independent of the sheet resolution.
// A leader ends at an original tracing vertex, never on a neighbouring climb.
const fraction=z.number().finite().min(0).max(1);
const panelPoint=z.object({x:fraction,y:fraction}).strict();
export const GuidePlacement=panelPoint.extend({
  point:pixel.optional(),via:z.array(panelPoint).max(32).optional()
}).refine(p=>!p.via?.length||p.point!==undefined,'A leader needs a tracing vertex');
const galleryAsset=z.object({assetId:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/u),
  width:pixel.positive(),height:pixel.positive(),byteSize:pixel.positive()});
const galleryDecision=z.object({
  direct:z.object({basis:z.string().regex(/^[a-f0-9]{64}$/u)}).optional(),
  // Supplied by the owner from the amendment journal, never from a record.
  ordered:z.boolean().optional(),
  continued:z.array(z.object({id:z.string(),pinned:pixel,head:pixel})).optional(),
  sheetId:z.string(),imageSha256:z.string(),revisionId:z.string(),backgroundSha256:z.string(),
  frames:z.array(z.object({clean:galleryAsset,original:galleryAsset,lines:z.array(z.object({
    climbId:z.string(),label:z.string().min(1),revision:pixel,points:z.array(panelPoint).min(2).max(4096),
    original:galleryAsset.optional(),placement:GuidePlacement.optional()})).min(1).max(128)})).min(1).max(64)
});
const panelDecision=z.object({
  legacyId:z.string(),sheetId:z.string(),
  panel:z.object({box:z.tuple([pixel,pixel,pixel,pixel]),imageSize:z.tuple([pixel,pixel]),
    imageSha256:z.string(),revisionId:z.string(),backgroundSha256:z.string(),markedSha256:z.string(),legacyRevision:z.string(),legacySha256:z.string()}),
  lines:z.array(z.object({climbId:z.string(),revision:pixel,label:z.string().min(1),placement:GuidePlacement.optional()})).min(1).max(128)
});
const ownerTrace=z.object({
  // In-process owner proof only. JSON cannot supply a Map. Strip it from
  // public details and retain the original approved revision on every line.
  revisionLinks:z.instanceof(Map<string,{from:number;to:number}>).optional(),
  contract:z.literal('rockexplorer.trace.v2'),version:z.string().uuid(),parent:z.string(),
  coverage:z.object({
    contract:z.literal('rockexplorer.coverage.v1'),
    claims:z.array(z.object({id:z.string(),parent:z.string(),revision:pixel,label:z.string(),
      members:z.array(z.string()).min(1).max(256)})).min(1).max(256),
    missing:z.array(z.string()).max(256)
  }).optional(),
  equivalents:z.array(z.union([
    z.object({photo:z.string(),asset:z.string(),origin:z.string()}),
    z.object({photo:z.string(),asset:z.string(),background:z.string(),render:z.string(),revision:z.string()})
  ])).optional(),
  original:z.string().regex(/^[a-f0-9]{64}$/),origin:z.string(),asset:z.string(),backgroundId:z.string(),
  clean:z.string().regex(/^[a-f0-9]{64}$/),size:z.tuple([pixel.positive(),pixel.positive()]),
  lines:z.array(z.object({climbId:z.string(),revision:pixel,label:z.string().min(1),
    parent:z.string().optional(),members:z.array(z.string()).min(1).max(256).optional(),
    points:z.array(panelPoint).min(2).max(4096),gaps:z.array(pixel).max(4096).optional(),placement:GuidePlacement})).min(1).max(256)
});
export function ownerTraces(item:ClimbingRecord,media:ClimbingRecord['media'],records:ReadonlyMap<string,ClimbingRecord>,decisions:unknown[]=[]){
  const holder=item.climb?item.parentId:item.id;
  const valid=decisions.flatMap(raw=>{
    const verdict=ownerTrace.safeParse(raw);
    if(!verdict.success)return [];
    const {revisionLinks,...t}=verdict.data,ids=t.lines.map(l=>l.climbId);
    const bound=(r:ClimbingRecord,revision:number)=>{
      const link=revisionLinks?.get(r.id);
      return r.revision===revision||(link?.from===revision&&link.to===r.revision);
    };
    const parents=new Set(t.lines.map(l=>l.parent??t.parent));
    if(!holder||!parents.has(holder)||t.original===t.clean||new Set(ids).size!==ids.length||
      (item.climb&&!ids.includes(item.id))||!['guide-plate:'+t.original,'guide-photo:'+t.original].includes(t.origin))return [];
    const exact=(m:Asset)=>m.provider==='CATALOG'&&m.status==='READY'&&m.kind==='PHOTO'&&!m.documentaryPhoto&&
      !m.preparation&&!m.publication&&!m.imageView&&(!m.visibility||m.visibility==='PUBLIC');
    const matches=(m:Asset,keys:string[])=>m.problemIds.length===keys.length&&m.problemIds.every((id,i)=>id===keys[i]);
    const source=(m:Asset)=>exact(m)&&m.id===t.origin&&m.sha256===t.original&&m.assetId===t.asset;
    const frame=(m:Asset)=>exact(m)&&matches(m,ids)&&m.id==='guide-frame:'+t.clean&&m.sha256===t.clean&&
      m.assetId===t.backgroundId&&m.versionId===t.version;
    if(!media.some(source)||!media.some(frame))return [];
    for(const id of parents)if(id!==holder&&!records.get(id)?.media.some(frame))return [];
    if(t.coverage){
      // Check the entire original binding even for a subset. Expose only
      // published members in presentation. The source record stays intact.
      const {claims,missing}=t.coverage;
      const all=new Set(claims.map(c=>c.id));
      if(all.size!==claims.length||ids.some(id=>!all.has(id))||
        JSON.stringify(missing)!==JSON.stringify(claims.filter(c=>!ids.includes(c.id)).map(c=>c.id)))return [];
      for(const claim of claims){
        const r=records.get(claim.id),line=t.lines.find(l=>l.climbId===claim.id);
        if(!r?.climb||r.parentId!==claim.parent||r.stage==='ARCHIVED'||!bound(r,claim.revision)||
          r.printedLabel!==claim.label||!r.media.some(m=>source(m)&&matches(m,claim.members))||
          (line&&(line.revision!==claim.revision||line.parent!==claim.parent||JSON.stringify(line.members)!==JSON.stringify(claim.members))))return [];
      }
    }
    for(const l of t.lines){
      const r=records.get(l.climbId);
      if(!r||!r.climb||r.parentId!==(l.parent??t.parent)||r.stage==='ARCHIVED'||!bound(r,l.revision)||r.printedLabel!==l.label||
        !r.media.some(m=>source(m)&&matches(m,l.members??ids))||fieldVerification(r,'printedLabel')||fieldVerification(r,'climb','drawings')||
        pendingSourceLine(r,{sha256:t.original,imageView:{id:t.origin,role:'ORIGINAL',originalSha256:t.original,processing:'READY'}})||
        (l.gaps?.some(i=>i>=l.points.length-1))||(l.placement.point!==undefined&&l.placement.point>=l.points.length))return [];
    }
    // The alternate source is bound to the exact approved preparation.
    // A changed legacy rendering must be reconsidered independently.
    const equivalents=t.equivalents?.filter(pair=>'origin' in pair?
      pair.photo!==t.original&&['guide-photo:'+pair.photo,'guide-plate:'+pair.photo].includes(pair.origin)&&
      ids.every(id=>records.get(id)?.media.some(m=>exact(m)&&m.id===pair.origin&&m.assetId===pair.asset&&
        m.sha256===pair.photo&&m.problemIds.length===ids.length&&ids.every(k=>m.problemIds.includes(k)))):
      media.some(m=>m.provider==='CATALOG'&&m.kind==='PHOTO'&&
      !m.documentaryPhoto&&m.sha256===pair.photo&&m.assetId===pair.asset&&m.status==='READY'&&m.imageView?.role==='ORIGINAL')&&
      media.some(m=>m.provider==='CATALOG'&&m.sha256===pair.background&&m.preparation?.originalSha256===pair.photo&&
        m.preparation.outputSha256===pair.background))
    const {coverage,...trace}=t;
    return [{...trace,equivalents,memberIds:coverage?ids:media.find(source)!.problemIds,
      ...(coverage?{incremental:true}:{})}];
  });
  // The writer only extends a reviewed subset. Keep an older version as
  // fallback if its successor is stale or no longer available.
  return valid.filter(t=>!t.incremental||!valid.some(other=>other.original===t.original&&
    other.lines.length>t.lines.length&&t.lines.every(l=>other.lines.some(o=>o.climbId===l.climbId))));
}

export function tracePresentation(media:ClimbingRecord['media'],traces:ReturnType<typeof ownerTraces>){
  return media.map(m=>{
    const trace=traces.find(t=>t.incremental&&t.original===m.sha256&&t.origin===m.id&&t.asset===m.assetId);
    return trace?{...m,problemIds:trace.memberIds}:m;
  });
}

export function guideLayers(item:ClimbingRecord,media:ClimbingRecord['media'],records:ReadonlyMap<string,ClimbingRecord>,decisions:unknown[]=[]){
  const index=publicationIndex(records);
  const photos=new Set(media.filter(m=>m.kind==='PHOTO'&&m.status==='READY'&&!m.documentaryPhoto).map(m=>m.sha256));
  const holder=item.climb?records.get(item.parentId??''):item;
  // A legacy guide upload can be a signed tracing witness without being an
  // attested camera photo. Keep it out of publishedMedia and the media API.
  const witnesses=decisions.length&&holder?holder.media.filter(m=>m.kind==='TOPO'&&m.provider==='ROCKDEV'&&
    m.publication&&!media.some(v=>v.id===m.id)):[];
  return [...media,...witnesses].flatMap(m=>{
    const p=m.publication;
    if(!p)return [];
    const witness=witnesses.includes(m);
    const prepared=m.preparation&&m.preparation.outputSha256===p.photoSha256&&
      m.preparation.verificationId===p.preparationEvidenceId;
    // A native upload remains an upload. Only the exact signed frame can
    // supply replacement pixels and geometry. Never infer cleanup for it.
    const direct=decisions.flatMap(raw=>{
      const parsed=galleryDecision.safeParse(raw);
      if(!parsed.success||!parsed.data.direct||!holder)return [];
      const g=parsed.data;
      if(!TopoPublicationV2Schema.safeParse(p).success||m.preparation||p.preparationEvidenceId!==null||
        p.originalSha256!==p.photoSha256||index.documentary.has(p.photoSha256)||
        !holder.media.some(v=>v.id===p.viewId&&v.kind==='PHOTO'&&v.provider==='ROCKDEV'&&v.status==='READY'&&
          !v.documentaryPhoto&&v.sha256===p.photoSha256)||
        p.routes.some(route=>{
          const r=records.get(route.climbId);
          return !r||r.stage==='ARCHIVED'||r.kind!==route.kind||r.parentId!==holder.id||
            r.climb?.sectorId!==holder.parentId||pendingSourceLine(r,m);
        }))return [];
      return g.sheetId===m.id&&g.revisionId===p.revisionId&&g.imageSha256===p.imageSha256&&
        g.backgroundSha256===p.photoSha256&&g.frames.length===1&&holder.media.some(v=>v.id===m.id&&
          v.provider==='ROCKDEV'&&v.status==='READY'&&v.sha256===p.imageSha256&&v.versionId===p.revisionId)
        ?[g]:[];
    });
    if((witness||!prepared)&&direct.length!==1)return [];
    const frame=direct.length===1?direct[0]!.frames[0]:undefined;
    const lines=p.routes.flatMap(({climbId})=>{
      const r=records.get(climbId);
      if(!r?.printedLabel||fieldVerification(r,'printedLabel')||fieldVerification(r,'climb','drawings'))return [];
      if(frame){
        const line=frame.lines.find(l=>l.climbId===climbId);
        return line?[{climbId,label:r.printedLabel,points:line.points}]:[];
      }
      const paths=r.climb?.drawings.filter(d=>d.photoSha256===p.photoSha256);
      if(paths?.length!==1)return [];
      return [{climbId,label:r.printedLabel,points:paths[0]!.points}];
    });
    if(!lines.some(l=>l.climbId===item.id||records.get(l.climbId)?.parentId===item.id))return [];
    // A reviewed panel can refer to an older rendering. Its digest is only
    // a join key for the reader, never a selectable image or a cleanup proof.
    const crops=new Map<string,string>();
    for(const {climbId} of lines)for(const other of index.native.get(climbId)??[]){
      const old=other.publication;
      if(other.status==='READY'&&old&&other.sha256===old.imageSha256&&old.revisionId===other.versionId&&
         old.photoSha256!==p.photoSha256&&photos.has(old.photoSha256)&&old.expectedClimbIds.every(id=>p.expectedClimbIds.includes(id)))
        crops.set(old.imageSha256,old.photoSha256);
    }
    const matches=(a:z.infer<typeof galleryAsset>)=>media.some(v=>v.provider==='CATALOG'&&v.kind==='PHOTO'&&
      v.status==='READY'&&v.id==='guide-frame:'+a.sha256&&v.sha256===a.sha256&&v.assetId===a.assetId&&
      v.byteSize===a.byteSize&&!v.documentaryPhoto&&!v.publication);
    const frames=decisions.flatMap(raw=>{
      const parsed=galleryDecision.safeParse(raw);if(!parsed.success||!holder)return [];
      const g=parsed.data;
      if(Boolean(g.direct)!==Boolean(frame))return [];
      if(g.sheetId!==m.id||g.revisionId!==p.revisionId||g.imageSha256!==p.imageSha256||
        g.backgroundSha256!==p.photoSha256)return [];
      const local=p.routes.filter(r=>records.get(r.climbId)?.parentId===holder.id);
      const all=g.frames.flatMap(frame=>frame.lines);
      if(!local.length||!local.every(r=>all.some(l=>l.climbId===r.climbId))||
        !g.frames.every(f=>matches(f.clean)&&matches(f.original)&&f.clean.sha256!==f.original.sha256&&
          f.lines.some(l=>!l.original||l.original.sha256===f.original.sha256)&&
          f.lines.every(l=>!l.original||(l.original.sha256!==f.clean.sha256&&matches(l.original)))&&
          new Set(f.lines.map(l=>l.climbId)).size===f.lines.length&&
          new Set(f.lines.map(l=>l.label)).size===f.lines.length)||
        !all.every(l=>records.get(l.climbId)?.parentId===holder.id&&
          (records.get(l.climbId)?.revision===l.revision||frame&&g.continued?.some(c=>c.id===l.climbId&&
            c.pinned===l.revision&&c.head===records.get(l.climbId)?.revision&&c.head>c.pinned))&&
          lines.some(v=>v.climbId===l.climbId&&v.label===l.label)&&
          (l.placement?.point===undefined||l.placement.point<l.points.length)))return [];
      return g.frames.map(f=>{
        const variants=f.lines.some(l=>l.original&&l.original.sha256!==f.original.sha256);
        const lines=f.lines.map(({original,...line})=>({...line,...(variants?{originalSha256:(original??f.original).sha256}:{})}));
        const selected=f.lines.find(l=>l.climbId===item.id)?.original??f.original;
        return {clean:f.clean.sha256,original:selected.sha256,
          size:[f.clean.width,f.clean.height] as [number,number],lines};
      });
    });
    if(frame&&(!frames.length||lines.length!==p.routes.length||frame.lines.length!==lines.length))return [];
    const reviewed=decisions.flatMap(raw=>{
      const parsed=panelDecision.safeParse(raw);if(!parsed.success)return [];
      const {legacyId,sheetId,panel,lines:order}=parsed.data;
      if(sheetId!==m.id||panel.imageSha256!==p.imageSha256||panel.revisionId!==p.revisionId||
        panel.backgroundSha256!==p.photoSha256||panel.markedSha256!==p.originalSha256||!photos.has(p.originalSha256))return [];
      const legacy=holder?.media.find(v=>v.id===legacyId&&v.status==='READY'&&v.provider==='ROCKDEV')?.publication;
      if(!holder||!legacy||legacy.revisionId!==panel.legacyRevision||legacy.photoSha256!==panel.legacySha256||legacy.expectedClimbIds.length!==order.length||
        !legacy.expectedClimbIds.every(id=>order.some(l=>l.climbId===id))||
        !order.every(l=>records.get(l.climbId)?.revision===l.revision&&records.get(l.climbId)?.parentId===holder.id&&
          lines.some(v=>v.climbId===l.climbId&&v.label===l.label)))return [];
      const placements=Object.fromEntries(order.flatMap(l=>l.placement?[[l.climbId,l.placement] as const]:[]));
      return [{box:panel.box,imageSize:panel.imageSize,legacy:panel.legacySha256,order:order.map(l=>l.climbId),
        ...(Object.keys(placements).length?{placements}:{})}];
    });
    return [{...(frame&&holder?{direct:true,selection:{holderId:holder.id,sheetId:m.id,basis:direct[0]!.direct!.basis,ordered:direct[0]!.ordered??false,
      members:frame.lines.map(l=>({id:l.climbId,pinned:l.revision,head:records.get(l.climbId)!.revision}))}}:{}),
      ...(frames.length?{frames}:{}),...(reviewed.length?{reviewed}:{}),imageSha256:p.imageSha256,revisionId:p.revisionId,photoSha256:p.photoSha256,lines,
      ...(crops.size?{cropSources:Object.fromEntries(crops)}:{})}];
  });
}
