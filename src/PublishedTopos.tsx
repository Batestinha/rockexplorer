import {Alert} from 'antd';
import type {ReactNode} from 'react';
import {TopoViewer} from './TopoViewer.js';
import {TopoCard,type TopoProblemDetails} from './PlacePresentation.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {TopoPresentationSchema} from './model.js';
import {mediaViews,type PublishedMedia} from './climbing/media-views.js';

/** The climbs one topo's legend lists: its publication's climbs, or before publication those its photos name. */
function viewClimbIds<T extends PublishedMedia>(view:ReturnType<typeof mediaViews<T>>[number]){
  const primary=view.processed??view.original!;
  return new Set(primary.publication?.expectedClimbIds??view.members.flatMap(m=>m.problemIds??[]));
}
/** Every climb some topo of this media lists in its legend. A place's climb list leaves these out, so a climb is never
 * listed twice on one screen (user 2026-11-19, Cova do Tritão). */
export function topoListedClimbIds(media:readonly PublishedMedia[]):Set<string>{
  return new Set(mediaViews(media).flatMap(view=>[...viewClimbIds(view)]));
}
/** Identical publication, legend, disclosure and status in every application.
 * Adapters supply authorized URLs and explicit actions, never drawing geometry. */
export function PublishedTopos<T extends PublishedMedia>({media,name,imageUrl,problems=[],presentations={},onClimb,actions}: {
  media:readonly T[];name:string;imageUrl:(media:T)=>string|undefined;problems?:readonly TopoProblemDetails[]|undefined;
  presentations?:Readonly<Record<string,unknown>>|undefined;onClimb?:((id:string)=>void)|undefined;
  actions?:((media:T)=>ReactNode)|undefined;
}){
  const {t}=useExplorerLanguage();
  return <div className="rockexplorer-published-topos">{mediaViews(media).map(view=>{
    const primary=view.processed??view.original!;
    const parsed=TopoPresentationSchema.safeParse(presentations[primary.id]??primary.presentation);
    const presentation=primary.publication&&parsed.success?parsed.data:undefined;
    const bound=viewClimbIds(view);
    const rows=problems.filter(p=>bound.has(p.id));
    const original=view.processed&&view.original?<TopoViewer url={imageUrl(view.original)} alt={`${name} · ${t('Original topo')}`}/>:undefined;
    return <TopoCard key={view.key} attribution={primary.attribution} original={original}
      actions={actions?.(primary)} preview={<>
        {view.pending?<Alert type={view.failed?'warning':'info'} message={t(view.failed?'Topo processing failed':'Original topo · processing incomplete')}/>:null}
        <TopoViewer url={imageUrl(primary)} alt={`${name} · ${t('Topo')}`} presentation={presentation} problems={rows} {...(onClimb?{onProblem:onClimb}:{})}/>
      </>}/>;
  })}</div>;
}
