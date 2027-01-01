import {z} from 'zod';
import type {ClimbingRecord} from './model.js';
import {fieldVerification} from './unverified.js';
import {GuidePlacement,pendingSourceLine} from './published-media.js';

const uuid=z.string().uuid();
const digest=z.string().regex(/^[a-f0-9]{64}$/u);
const positive=z.number().int().safe().positive();
const text=z.string().min(1).max(240).regex(/^[^\p{Cc}]+$/u).refine(v=>v.trim()===v);
const fraction=z.number().finite().min(0).max(1);
const point=z.object({x:fraction,y:fraction}).strict();
const ref=z.object({id:uuid,revision:positive,subjectId:z.string().min(1).max(512)}).strict();
const citation=z.object({gallery:positive,entry:positive,variant:z.enum(['original','image']),sha256:digest}).strict();
const segment=z.object({
  id:uuid,side:z.enum(['ENTRY','EXIT']),optional:z.boolean(),mark:text,uncertainty:text.nullable(),
  bindings:z.array(z.object({routeId:uuid,pitch:ref.nullable()}).strict()).max(32),
  readings:z.array(z.object({source:digest,mark:text.nullable(),grade:text.nullable(),uncertainty:text.nullable()}).strict()).max(32),
  points:z.array(point).min(2).max(4096),placement:GuidePlacement
}).strict();
const frame=z.object({
  previous:uuid.nullable(),source:digest,assetId:uuid,mediaRevision:positive,size:z.tuple([positive,positive]),
  routes:z.array(ref).min(1).max(64),stance:point.extend({id:uuid}).strict(),
  segments:z.array(segment).min(1).max(128),
  connections:z.array(z.object({entry:uuid,exit:uuid,uncertainty:text.nullable()}).strict()).max(256)
}).strict();
const distinct=(ids:string[])=>new Set(ids).size===ids.length;
export const SegmentTopo=z.object({
  sectorRevision:positive,capture:z.string().url().max(2048),sources:z.array(citation).min(1).max(16),
  frames:z.array(frame).min(1).max(8)
}).strict().superRefine((v,ctx)=>{
  const require=(ok:boolean,message:string)=>{if(!ok)ctx.addIssue({code:'custom',message});};
  const sources=new Set(v.sources.map(s=>s.sha256));
  require(sources.size===v.sources.length&&distinct(v.frames.map(f=>f.source)),'Duplicate exposure or witness');
  for(const f of v.frames){
    const routes=f.routes.map(r=>r.id),ids=f.segments.map(s=>s.id);
    const targets=new Set([...routes,...f.segments.flatMap(s=>s.bindings.flatMap(b=>b.pitch?[b.pitch.id]:[]))]);
    require(ids.every(id=>!targets.has(id)),'Use distinct segment and climb identities');
    require(sources.has(f.source)&&distinct(routes)&&distinct([...ids,f.stance.id]),'Missing source or repeated identity');
    require(distinct(f.connections.map(c=>c.entry+'/'+c.exit))&&f.connections.every(c=>
      f.segments.some(s=>s.side==='ENTRY'&&s.id===c.entry)&&f.segments.some(s=>s.side==='EXIT'&&s.id===c.exit)),
      'A connection must name one declared entry and one declared exit');
    for(const s of f.segments){
      const at=s.side==='ENTRY'?s.points.at(-1):s.points[0];
      require(at?.x===f.stance.x&&at.y===f.stance.y&&s.points.some(p=>p.x!==at.x||p.y!==at.y),
        'Draw each segment to or from the declared stance');
      require(s.placement.point===undefined||s.placement.point<s.points.length,'Unknown leader point');
      require(s.readings.every(r=>sources.has(r.source)),'Uncited reading');
      require(s.bindings.length>0||!!s.uncertainty,'State the unresolved association explicitly');
      require(distinct(s.bindings.map(b=>b.routeId))&&s.bindings.every(b=>routes.includes(b.routeId)),
        'Unknown or duplicate route binding');
    }
  }
});
type Frame=z.infer<typeof frame>;
export type SegmentDecision={version:string;original:string;sourceId:string;guide:string;sectorId:string;
  capture:string;sources:z.infer<typeof citation>[];frame:Frame};

// The importer and the authorized read projection use identical record predicates.
// An uncertain line can remain unbound. Context routes never become implicit links.
export function segmentPhoto(records:ReadonlyMap<string,ClimbingRecord>,holder:string,d:SegmentDecision){
  const f=d.frame,cliff=records.get(holder);
  function checked(id:string,kind:string,revision?:number){
    const r=records.get(id);
    if(!r||r.kind!==kind||r.visibility!=='PUBLIC'||r.obsolete||r.stage==='ARCHIVED'||
      (r.review&&r.review!=='ACCEPTED')||(revision!==undefined&&r.revision!==revision))
      throw Error('Stale or protected '+kind+' '+id);
    return r;
  }
  if(f.segments.some(s=>s.id===holder||s.id===d.sectorId))throw Error('Use distinct segment and place identities');
  checked(d.sectorId,'SECTOR');
  if(checked(holder,'CLIFF').parentId!==d.sectorId)throw Error('Cliff changed sector');
  function cited(pin:z.infer<typeof ref>,kind:string){
    const r=checked(pin.id,kind,pin.revision);
    if(r.climb?.sectorId!==d.sectorId||r.climb.rockId!==holder||fieldVerification(r,'printedLabel')||
      fieldVerification(r,'climb','drawings')||pendingSourceLine(r,{imageView:{id:'guide-photo:'+f.source,
        role:'ORIGINAL',originalSha256:f.source,processing:'READY'}})||
      r.sources.filter(s=>s.kind==='web'&&s.sourceId===d.sourceId&&s.subjectId===pin.subjectId&&
        s.guide===d.guide&&s.url===d.capture).length!==1)throw Error('Changed segment source or placement '+pin.id);
    return r;
  }
  const routes=f.routes.map(pin=>cited(pin,'ROUTE'));
  const photos=routes.map(r=>{
    const images=r.media.filter(m=>m.sha256===f.source&&m.assetId===f.assetId&&m.revision===f.mediaRevision&&
      m.provider==='CATALOG'&&m.status==='READY'&&m.kind==='PHOTO'&&(!m.visibility||m.visibility==='PUBLIC')&&
      !m.documentaryPhoto&&!m.preparation&&!m.publication&&!m.imageView&&
      ['guide-photo:'+f.source,'guide-plate:'+f.source].includes(m.id)&&m.problemIds.includes(r.id));
    if(r.parentId!==holder||images.length!==1)throw Error('Missing exact shared guide photograph '+r.id);
    return images[0]!;
  });
  const photo=photos[0]!;
  if(!photo||photos.some(m=>m.id!==photo.id||m.byteSize!==photo.byteSize)||
    [cliff,...routes].some(r=>r?.media.some(m=>m.publication?.originalSha256===f.source)))
    throw Error('Conflicting source photo or provider publication');
  for(const s of f.segments)for(const {routeId,pitch} of s.bindings){
    if(!pitch)continue;
    const r=cited(pitch,'PITCH');
    if(r.climb?.routeId!==routeId||!records.get(routeId)?.route?.pitchIds.includes(r.id))
      throw Error('Pitch does not belong to the declared route '+pitch.id);
  }
  return photo;
}

export function projectSegments(records:ReadonlyMap<string,ClimbingRecord>,holder:string,d:SegmentDecision){
  const photo=segmentPhoto(records,holder,d);
  const {frame:f,version,sourceId,original,sources}=d;
  const subjects=new Set([holder,...f.routes.map(r=>r.id)]);
  const segments=f.segments.map(s=>({...s,bindings:s.bindings.map(b=>{
    const id=b.pitch?.id??b.routeId;
    subjects.add(id);
    const r=records.get(id)!;
    return {routeId:b.routeId,id,name:fieldVerification(r,'name')?'':r.name};
  })}));
  return {photo,subjects,layer:{version,sourceId,original,sources,source:f.source,origin:photo.id,
    assetId:photo.assetId,size:f.size,stance:f.stance,routes:f.routes.map(r=>r.id),segments,connections:f.connections}};
}
