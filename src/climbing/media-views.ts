import {canOverlaySourcePhoto} from './topo-display.js';
import type {TopoPublicationV2} from './topo-publication.js';
import type {TopoPresentation} from '../model.js';
import type {MediaReferenceSchema} from './model.js';
import type {z} from 'zod';

export type PublishedMedia={id:string;kind:string;sha256?:string|null|undefined;status?:string|undefined;
  attribution?:string|undefined;provider?:string|undefined;revision?:number|undefined;revisionId?:string|null|undefined;
  problemIds?:readonly string[]|undefined;
  publication?:TopoPublicationV2|undefined;presentation?:TopoPresentation|undefined;
  documentaryPhoto?:z.infer<typeof MediaReferenceSchema.shape.documentaryPhoto>;
  preparation?:{originalSha256:string;outputSha256:string;verificationId?:string}|undefined;
  imageView?:{id:string;role:'ORIGINAL'|'CLEANED'|'PROCESSED';originalSha256:string;processing:'PENDING'|'FAILED'|'READY'}|undefined};

/** Group by exact original view bytes. Different crops and viewpoints retain their
 * own identity. A processed image can replace a group only if it covers every
 * accepted annotation for that view; two incomplete cards are never a substitute. */
export function mediaViews<T extends PublishedMedia>(media:readonly T[]){
  const cleaned=new Map(media.flatMap(m=>m.status==='READY'&&!m.documentaryPhoto&&m.preparation&&canOverlaySourcePhoto(m)?[[m.preparation.outputSha256,m.preparation.originalSha256] as const]:[]));
  const groups=new Map<string,{key:string;original?:T|undefined;processed?:T|undefined;pending:boolean;failed:boolean;members:T[]}>();
  for(const m of media){
    if(!['PHOTO','TOPO'].includes(m.kind)||!m.sha256||m.status==='ARCHIVED')continue;
    if(m.kind==='TOPO'&&m.provider==='ROCKDEV'&&!m.publication)continue;
    const p=m.publication;
    if(p&&(m.kind!=='TOPO'||m.status!=='READY'||p.imageSha256!==m.sha256||
        (m.revisionId??('versionId' in m?m.versionId:null))!==p.revisionId||
        !m.preparation||m.preparation.verificationId!==p.preparationEvidenceId||
        m.preparation.originalSha256!==p.originalSha256||
        !canOverlaySourcePhoto({kind:'PHOTO',sha256:p.photoSha256,preparation:m.preparation})))continue;
    const original=m.publication?.originalSha256??m.imageView?.originalSha256??m.preparation?.originalSha256??cleaned.get(m.sha256)??m.sha256;
    // A captioned documentary asset is displayed as received, never merged with a
    // background or replaced by a topo even if the underlying bytes match.
    const key=m.documentaryPhoto?'documentary:'+m.id+':'+m.sha256:cleaned.get(original)??original;
    const group=groups.get(key)??{key,pending:true,failed:false,members:[]};
    const existing=group.members.findIndex(other=>other.id===m.id&&other.sha256===m.sha256);
    if(existing===-1)group.members.push(m);else group.members[existing]={...group.members[existing]!,problemIds:[...new Set([...group.members[existing]!.problemIds??[],...m.problemIds??[]])]};
    group.failed||=m.imageView?.processing==='FAILED';
    if(!m.publication&&m.imageView?.role!=='CLEANED'&&(!group.original||m.sha256===key))group.original=m;
    groups.set(key,group);
  }
  for(const group of groups.values()){
    const rendered=group.members.filter(m=>m.publication&&m.publication.imageSha256===m.sha256&&m.status!=='PENDING');
    const expected=new Set(rendered.flatMap(m=>m.publication!.expectedClimbIds));
    group.processed=rendered.filter(m=>[...expected].every(id=>m.publication!.expectedClimbIds.includes(id)))
      .sort((a,b)=>(b.revision??0)-(a.revision??0)||a.id.localeCompare(b.id))[0];
    group.original??=group.members.find(m=>m.kind==='PHOTO'&&!m.publication);
    group.pending=!group.processed&&group.members.some(m=>m.imageView?.processing==='PENDING'||m.imageView?.processing==='FAILED'||m.provider==='CATALOG'&&!m.imageView&&!m.documentaryPhoto);
  }
  return [...groups.values()].filter(group=>group.original||group.processed);
}
