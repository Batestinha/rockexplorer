import {Alert} from 'antd';
import {useState,type ReactNode} from 'react';
import type {ClimbDetails} from './climbing/climb-details.js';
import {TopoViewer} from './TopoViewer.js';
import {TopoCard,type TopoProblemDetails} from './PlacePresentation.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {TopoPresentationSchema} from './model.js';
import {mediaViews,type PublishedMedia} from './climbing/media-views.js';
import {pendingLinesForPhoto,type PendingClimbLine} from './climbing/line-presentation.js';
import type {VerificationEntry} from './climbing/unverified.js';
import {unverifiedAccessibleName} from './UnverifiedPresentation.js';
import {ClimbLinePending} from './ClimbLineStatus.js';

/** A rendered derivative can already contain ink. Hiding only the legend is insufficient. */
function mediaIdentities(item:PublishedMedia){
  return [item.publication?.originalSha256,item.publication?.photoSha256,item.imageView?.originalSha256,
    item.preparation?.originalSha256,item.kind==='PHOTO'&&!item.publication&&!item.preparation?item.sha256:undefined];
}
export function topoMediaWithoutPendingLines<T extends PublishedMedia>(media:readonly T[],
    pending:ReadonlyMap<string,readonly PendingClimbLine[]>,ownLines:readonly PendingClimbLine[]=[]){
  if(!pending.size&&!ownLines.length)return media;
  return media.filter(item=>{
    if(item.kind==='PHOTO'&&!item.publication&&!item.presentation&&item.imageView?.role!=='PROCESSED')return true;
    const identities=mediaIdentities(item);
    if(pendingLinesForPhoto(ownLines,...identities).length)return false;
    const subjects=[...(item.problemIds??[]),...(item.publication?.expectedClimbIds??[]),
      ...(item.presentation?.routes.map(route=>route.problemId)??[])];
    return (subjects.length>0||!pending.size)&&subjects.every(subject=>!pendingLinesForPhoto(pending.get(subject)??[],...identities).length);
  });
}

function SourceTrace({url,name,drawings}:{url:string;name:string;drawings:ClimbDetails['drawings']}){
  const {t}=useExplorerLanguage(),[visible,setVisible]=useState(true),[loaded,setLoaded]=useState(false);
  return <figure className="rockexplorer-topo">
    <div style={{position:'relative',width:'fit-content',maxWidth:'100%'}}>
      <img className="boulder-photo" src={url} alt={name+' · '+t('Source photo')} onLoad={()=>setLoaded(true)} onError={()=>setLoaded(false)}
        style={{display:'block',maxWidth:'100%',height:'auto'}}/>
      {visible&&loaded&&<svg viewBox="0 0 1 1" preserveAspectRatio="none" role="img" aria-label={name+' · '+t('Drawn line')}
        style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}}>
        {drawings.map((d,i)=><polyline key={i} points={d.points.map(p=>p.x+','+p.y).join(' ')}
          fill="none" stroke="#dc2072" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke">
          <title>{d.label??name}</title></polyline>)}
      </svg>}
    </div>
    <figcaption><label><input type="checkbox" checked={visible} onChange={event=>setVisible(event.target.checked)}/>{t('Show route line')}</label></figcaption>
  </figure>;
}

/** Identical publication, legend, disclosure and status in every application.
 * Adapters supply authorized URLs and explicit actions, never drawing geometry. */
export function PublishedTopos<T extends PublishedMedia>({media,name,nameVerification,imageUrl,problems=[],presentations={},onClimb,actions,pendingLines=[],sourceDrawings=[]}: {
  media:readonly T[];name:string;nameVerification?:VerificationEntry|undefined;imageUrl:(media:T)=>string|undefined;problems?:readonly TopoProblemDetails[]|undefined;
  presentations?:Readonly<Record<string,unknown>>|undefined;onClimb?:((id:string)=>void)|undefined;
  actions?:((media:T)=>ReactNode)|undefined;pendingLines?:readonly PendingClimbLine[]|undefined;sourceDrawings?:ClimbDetails['drawings']|undefined;
}){
  const {t}=useExplorerLanguage(),accessibleName=unverifiedAccessibleName(name,nameVerification,t);
  const pending=new Map(problems.flatMap(problem=>problem.pendingLines?.length?[[problem.id,problem.pendingLines] as const]:[]));
  const safe=media.map(item=>{
    const parsed=TopoPresentationSchema.safeParse(presentations[item.id]);
    return parsed.success?{...item,presentation:parsed.data}:item;
  });
  return <div className="rockexplorer-published-topos">{[...new Set(pendingLines.map(line=>line.reason))].map(reason=><ClimbLinePending key={reason} reason={reason} expanded/>)}
    {mediaViews(topoMediaWithoutPendingLines(safe,pending,pendingLines)).map(view=>{
    const primary=view.processed??view.original!;
    // Documentary photographs have no route, cleanup or drawing authority. The
    // climb's own processing holds are still shown above the photo collection.
    if(primary.documentaryPhoto)return <TopoCard key={view.key} attribution={primary.attribution} preview={<>
      <div>{t('Documentary photo')}</div>
      <TopoViewer url={imageUrl(primary)} alt={`${accessibleName} · ${t('Documentary photo')}`}/>
    </>}/>;
    const parsed=TopoPresentationSchema.safeParse(presentations[primary.id]??primary.presentation);
    const presentation=primary.publication&&parsed.success?parsed.data:undefined;
    const bound=new Set(primary.publication?.expectedClimbIds??view.members.flatMap(m=>m.problemIds??[]));
    const rows=problems.filter(p=>bound.has(p.id)).map(row=>({...row,linePendingReason:
      pendingLinesForPhoto(row.pendingLines??[],view.key).map(line=>line.reason).join(' · ')||undefined}));
    const viewReasons=pendingLinesForPhoto(pendingLines,view.key).map(line=>line.reason);
    const url=imageUrl(primary),drawings=primary.imageView?.role==='ORIGINAL'&&primary.kind==='PHOTO'&&!viewReasons.length?
      sourceDrawings.filter(d=>d.photoId===primary.id&&d.photoSha256===primary.sha256):[];
    const original=view.processed&&view.original?<TopoViewer url={imageUrl(view.original)} alt={`${accessibleName} · ${t('Original topo')}`}/>:undefined;
    return <TopoCard key={view.key} attribution={primary.attribution} original={original}
      actions={actions?.(primary)} preview={<>
        {view.pending?<Alert type={view.failed?'warning':'info'} message={t(view.failed?'Topo processing failed':'Original topo · processing incomplete')}/>:null}
        {[...new Set(viewReasons)].map(reason=><ClimbLinePending key={reason} reason={reason}/>)}
        {url&&drawings.length?<SourceTrace key={primary.sha256} url={url} name={accessibleName} drawings={drawings}/>:
          <TopoViewer url={url} alt={`${accessibleName} · ${t(viewReasons.length?'Source photo':'Topo')}`} presentation={presentation} problems={rows} {...(onClimb?{onProblem:onClimb}:{})}/>}
      </>}/>;
  })}</div>;
}
