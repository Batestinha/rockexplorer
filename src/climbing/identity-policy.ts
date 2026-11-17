import type {ClimbingRecord} from './model.js';
import {canonicalValue} from './record-state.js';
import {canOverlaySourcePhoto} from './topo-display.js';

export type IdentityMatch={leftId:string;rightId:string;confidence:'CORROBORATED'|'POSSIBLE';evidence:string[]};
/** Names, grades and distance never authorize a merge. Exact image identity,
 * exact accepted annotation geometry, kind and physical/context assignment
 * together can corroborate one climb. Uncertain matches stay as distinct IDs. */
export function identityMatches(records:readonly ClimbingRecord[]):IdentityMatch[]{
  const buckets=new Map<string,ClimbingRecord[]>(),matches=new Map<string,IdentityMatch>();
  const acceptedPhotos=new Set(records.filter(r=>r.stage!=='ARCHIVED').flatMap(r=>r.media.filter(m=>m.status==='READY'&&canOverlaySourcePhoto(m)).map(m=>m.id+'\0'+m.sha256)));
  const add=(key:string,r:ClimbingRecord)=>{const group=buckets.get(key)??[];if(group.length<=100)group.push(r);buckets.set(key,group);};
  for(const r of records){
    if(r.stage==='ARCHIVED'||!['PROBLEM','ROUTE','PITCH','BOULDER','CLIFF'].includes(r.kind))continue;
    const parent=r.climb?.rockId??r.climb?.sectorId??r.parentId;if(!parent)continue;
    if(r.name.trim())add('name:'+canonicalValue([r.kind,parent,r.name.normalize('NFKC').trim().toLocaleLowerCase('en')]),r);
    const geometry=new Map<string,Set<string>>();
    for(const d of r.climb?.drawings??[])if(acceptedPhotos.has(d.photoId+'\0'+d.photoSha256)){
      const strokes=geometry.get(d.photoSha256)??new Set<string>();
      strokes.add(canonicalValue(d.points));geometry.set(d.photoSha256,strokes);
    }
    for(const [photo,strokes] of geometry){
      // A shared start is common on variants. Match the whole accepted tracing.
      add('annotation:'+canonicalValue([r.kind,parent,r.climb?.routeId??null,r.variantOfId??null,photo,[...strokes].sort()]),r);
    }
  }
  for(const [key,group] of buckets){
    const unique=[...new Map(group.map(r=>[r.id,r])).values()].sort((a,b)=>a.id.localeCompare(b.id));
    // Generic names in huge collections are not useful duplicate candidates.
    if(unique.length>100)continue;
    for(let i=0;i<unique.length;i++)for(const right of unique.slice(i+1)){
      const left=unique[i]!,id=left.id+'\0'+right.id,prior=matches.get(id);
      if(key.startsWith('annotation:'))matches.set(id,{leftId:left.id,rightId:right.id,confidence:'CORROBORATED',
        evidence:['same-kind','same-parent','exact-image-and-accepted-annotation:'+key.slice(11)]});
      else if(!prior)matches.set(id,{leftId:left.id,rightId:right.id,confidence:'POSSIBLE',evidence:['same-kind','same-parent','same-name']});
    }
  }
  return [...matches.values()];
}
