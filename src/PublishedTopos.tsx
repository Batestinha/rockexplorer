import {Alert} from 'antd';
import type {ReactNode} from 'react';
import {TopoViewer} from './TopoViewer.js';
import {TopoCard,type TopoProblemDetails} from './PlacePresentation.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {TopoPresentationSchema} from './model.js';
import {mediaViews,type PublishedMedia} from './climbing/media-views.js';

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
    const bound=new Set(primary.publication?.expectedClimbIds??view.members.flatMap(m=>m.problemIds??[]));
    const rows=problems.filter(p=>bound.has(p.id));
    const original=view.processed&&view.original?<TopoViewer url={imageUrl(view.original)} alt={`${name} · ${t('Original topo')}`}/>:undefined;
    return <TopoCard key={view.key} attribution={primary.attribution} original={original}
      actions={actions?.(primary)} preview={<>
        {view.pending?<Alert type={view.failed?'warning':'info'} message={t(view.failed?'Topo processing failed':'Original topo · processing incomplete')}/>:null}
        <TopoViewer url={imageUrl(primary)} alt={`${name} · ${t('Topo')}`} presentation={presentation} problems={rows} {...(onClimb?{onProblem:onClimb}:{})}/>
      </>}/>;
  })}</div>;
}
