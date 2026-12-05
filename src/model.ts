import type {PendingSourceAssessment} from './climbing/source-assessment-presentation.js';
import type {FacilityDetails} from './climbing/facility.js';
import type {Verification} from './climbing/unverified.js';
import type {MediaReferenceSchema} from './climbing/model.js';
import {z} from 'zod';

export type ExplorerPathEntry = {id:string;name:string;kind:string;verification?:Verification|undefined;sourceAssessments?:readonly PendingSourceAssessment[]|undefined};
export type ExplorerBadge = {label:string;color?:string|undefined};
export type ExplorerNode = {
  id:string; parentId:string|null; name:string; kind:string;
  path:readonly ExplorerPathEntry[]; updatedAt:string; grade:string|null;
  description?:string|undefined; source?:string|undefined;
  mapTargetId:string|null; mediaTargetId:string|null;
  mediaLabel?:string|undefined;
  hasChildren:boolean; matched:boolean;
  badges?:readonly ExplorerBadge[]|undefined;
  thumbnail?:{url:string;alt:string}|undefined;
  /** Recorded protection, when the application's inventory supplies it. */
  facility?:FacilityDetails|undefined;protectionStyle?:'SPORT'|'TRAD'|'MIXED'|'UNKNOWN'|undefined;
  /** The record's unverified readings (details.verification): a marked name or grade carries "Unverified" in the list. */
  verification?:Verification|undefined;
  linePendingReason?:string|undefined;
  sourceAssessments?:readonly PendingSourceAssessment[]|undefined;
  review?:string|undefined;
};
export type ExplorerListMode = 'tree'|'flat';
export type ExplorerSort = 'path'|'last-edit'|'grade';
export type ExplorerCamera = {center:[number,number];zoom:number;bearing:number;pitch:number};
export type ExplorerState = {
  view:'map'|'list'; query:string; mode:ExplorerListMode; sort:ExplorerSort;
  selectedId:string|null; expandedIds:readonly string[]; camera?:ExplorerCamera|undefined;
};
export type ExplorerPage = {nodes:readonly ExplorerNode[];nextCursor:string|null;total?:number|undefined};
/** The list and the results panel follow the search query; the map does not.
 * Searching narrows what is listed, never which places are drawn (see useExplorerMapItems). */
export type ExplorerDataSource = {
  browse(input:{query:string;mode:ExplorerListMode;sort:ExplorerSort;parentId?:string;cursor?:string;signal:AbortSignal}):Promise<ExplorerPage>;
};
export type ExplorerTreeItem = ExplorerPathEntry & {record?:ExplorerNode;children:ExplorerTreeItem[]};

/** A filtered match carries its ancestry; ancestors are context, not extra matches. */
export function explorerTree(nodes:readonly ExplorerNode[]):ExplorerTreeItem[] {
  const items=new Map<string,ExplorerTreeItem>(),roots:ExplorerTreeItem[]=[];
  for(const node of nodes){
    const seen=new Set<string>();
    const path=node.path.length?node.path:[{id:node.id,name:node.name,kind:node.kind}];
    let parent:ExplorerTreeItem|undefined;
    for(const part of path.slice(0,35)){
      if(seen.has(part.id))break;
      seen.add(part.id);
      let item=items.get(part.id);
      if(!item){item={...part,children:[]};items.set(part.id,item);
        (parent?parent.children:roots).push(item);}
      if(part.id===node.id)item.record=node;
      parent=item;
    }
  }
  return roots;
}

const TopoPresentationV1Object=z.object({
  schemaVersion:z.literal(1),photoId:z.string().uuid(),documentId:z.string().uuid(),revisionId:z.string().uuid(),
  sha256:z.string().regex(/^[a-f0-9]{64}$/),
  routes:z.array(z.object({problemId:z.string().min(1).max(512),number:z.number().int().positive(),
    color:z.string().regex(/^#[a-f0-9]{6}$/i),labelDrawn:z.boolean(),
    /** The guide's printed number drawn in place of the sequential one. */
    label:z.string().min(1).max(24).optional(),
    name:z.string().max(500).nullable(),grade:z.string().max(120).nullable()}).strict()).max(256),
}).strict();
export const TopoClimbReferenceSchema=z.object({kind:z.enum(['PROBLEM','ROUTE','PITCH']),id:z.string().min(1).max(512)}).strict();
const TopoPresentationV2Object=TopoPresentationV1Object.extend({schemaVersion:z.literal(2),
  photoId:z.string().min(1).max(512),documentId:z.string().min(1).max(512),revisionId:z.string().min(1).max(512),
  routes:z.array(TopoPresentationV1Object.shape.routes.element.extend({climb:TopoClimbReferenceSchema}).strict()).max(256),
}).strict();
/** V2 retains problemId as a wire alias for older renderers, with a typed target bound to the same digest. */
export const TopoPresentationSchema=z.union([TopoPresentationV1Object,TopoPresentationV2Object]).superRefine((value,ctx)=>{
  if(value.schemaVersion===2&&value.routes.some(r=>r.climb.id!==r.problemId))ctx.addIssue({code:'custom',message:'Topo target identity must match its wire alias'});
  if(new Set(value.routes.map(r=>r.problemId)).size!==value.routes.length||
      new Set(value.routes.map(r=>r.number)).size!==value.routes.length||
      new Set(value.routes.flatMap(r=>r.label===undefined?[]:[r.label])).size!==value.routes.filter(r=>r.label!==undefined).length)
    ctx.addIssue({code:'custom',message:'Topo route identities and numbers must be unique'});
});
export type TopoPresentation=z.infer<typeof TopoPresentationSchema>;

/** Explorer item media, every kind the explorer item carries. A guide's own map (SOURCE_MAP, owner schema 14) and a guide's drawn
 * topo shown read-only (GUIDE_DRAWING, 2.8.0) are ordered after topos and never have a topo presentation (2.8.6: the kind was
 * missing here, so an application narrowing an explorer item's media had to drop drawings by hand). */
export type ExplorerMedia={id:string;kind:'PHOTO'|'TOPO'|'SOURCE_MAP'|'GUIDE_DRAWING';status:'READY'|'PENDING';sha256:string|null;revisionId:string|null;attribution:string;documentaryPhoto?:z.infer<typeof MediaReferenceSchema.shape.documentaryPhoto>};
export function orderedExplorerMedia<T extends ExplorerMedia>(media:readonly T[],order:readonly string[]=[]):T[]{
  const rank=new Map(order.map((id,index)=>[id,index]));
  return [...media].sort((a,b)=>Number(b.kind==='TOPO')-Number(a.kind==='TOPO')||
    (rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
}
export function presentationForMedia(media:ExplorerMedia,raw:unknown):TopoPresentation|undefined{
  const parsed=TopoPresentationSchema.safeParse(raw);
  return parsed.success&&!media.documentaryPhoto&&media.kind==='TOPO'&&parsed.data.documentId===media.id&&
    parsed.data.revisionId===media.revisionId&&parsed.data.sha256===media.sha256?parsed.data:undefined;
}


/** Saved short Explorer items written before 2.15.3 may still have the
 * authoritative documentary citation in their full, validated same view.
 * Bind the fallback to the same media identity and bytes, never to a caption. */
export function documentaryPhotoForMedia(item:{view?:{media:ReadonlyArray<{id:string;sha256?:string|null|undefined;documentaryPhoto?:ExplorerMedia['documentaryPhoto']}>}|undefined},
  media:ExplorerMedia):ExplorerMedia['documentaryPhoto']{
  return media.documentaryPhoto??item.view?.media.find(m=>m.id===media.id&&m.sha256===media.sha256)?.documentaryPhoto;
}
