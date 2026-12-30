import {useExplorerLanguage} from './ExplorerProvider.js';
import {TopoCard,type TopoProblemDetails} from './PlacePresentation.js';
import {TopoViewer} from './TopoViewer.js';
import type {ClimbingRecord} from './climbing/model.js';

type Media=ClimbingRecord['media'][number];
type Source={sourceId:string;title?:string|undefined};
/** One drawing as shown: its figure (or page), the page behind a figure, and the climbs it still shows. */
export type GuideDrawingView={key:string;shown:Media;page?:Media|undefined;climbIds:string[]};

/** A guide's drawn topos (user, 2026-11-20): the guide's original illustration, read-only, shown for the climbs no photo
 * topo covers yet. A figure is shown with its printed page one click away; a drawing covering no climb any more is gone. */
export function guideDrawingViews(media:readonly Media[],covered:ReadonlySet<string>):GuideDrawingView[]{
  const groups=new Map<string,{figure?:Media;page?:Media}>();
  for(const m of media){
    if(m.kind!=='GUIDE_DRAWING'||m.status==='ARCHIVED'||!m.sha256)continue;
    const key=m.source&&m.source.role!=='WEB'?`${m.source.sourceDocumentId}:${m.source.mapId}`:m.id,group=groups.get(key)??{};
    if(m.source?.role==='FIGURE')group.figure??=m;else group.page??=m;groups.set(key,group);
  }
  return [...groups].flatMap(([key,{figure,page}])=>{
    const shown=figure??page!,climbIds=[...new Set([...(figure?.problemIds??[]),...(page?.problemIds??[])])].filter(id=>!covered.has(id));
    return climbIds.length?[{key,shown,...(figure&&page?{page}:{}),climbIds}]:[];
  }).sort((a,b)=>(a.shown.source?.order??0)-(b.shown.source?.order??0)||a.key.localeCompare(b.key));
}

/** The drawing cards of a record's topo section: "Croqui do guia · <guide>, p. N", no overlay, no actions, the climbs it
 * shows listed beneath as on any topo. */
export function GuideDrawings({views,imageUrl,problems,sources,onClimb}:{views:readonly GuideDrawingView[];imageUrl:(media:Media)=>string|undefined;
  problems:readonly TopoProblemDetails[];sources:readonly Source[];onClimb?:((id:string)=>void)|undefined}){
  const {t}=useExplorerLanguage();
  if(!views.length)return null;
  return <div className="rockexplorer-guide-drawings">{views.map(view=>{
    const source=view.shown.source,title=sources.find(s=>s.sourceId===source?.sourceId)?.title,
      page=source&&source.role!=='WEB'?(source.printedPage??source.page):undefined;
    const caption=[t('Guide drawing'),[title,page!==undefined?t('p. {page}',{page}):undefined].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
    const rows=view.climbIds.flatMap(id=>problems.find(p=>p.id===id)??[]);
    const original=view.page?<TopoViewer url={imageUrl(view.page)} alt={`${caption} · ${t('Original page')}`}/>:undefined;
    return <TopoCard key={view.key} attribution={caption} {...(original?{original}:{})}
      preview={<TopoViewer url={imageUrl(view.shown)} alt={caption} problems={rows} {...(onClimb?{onProblem:onClimb}:{})}/>}/>;
  })}</div>;
}
