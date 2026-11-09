import {useEffect,useState,type ReactNode} from 'react';
import {Alert,Button,Image,Skeleton,Typography} from 'antd';
import {ProblemDetails,type TopoProblemDetails} from './PlacePresentation.js';
import type {TopoPresentation} from './model.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
export function TopoViewer({url,alt,presentation,problems=[],pending=false,error,onRetry,actions,onProblem}: {
  url:string|undefined;alt:string;presentation?:TopoPresentation|undefined;pending?:boolean|undefined;
  error?:string|undefined;onRetry?:()=>void;actions?:ReactNode;onProblem?:(id:string)=>void;problems?:readonly TopoProblemDetails[]|undefined;
}){
  const {t}=useExplorerLanguage();const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[url]);
  const details=new Map(problems.map(problem=>[problem.id,problem]));
  const rows:TopoProblemDetails[]=[...(presentation?.routes??[])].sort((a,b)=>a.number-b.number).map(route=>({
    ...details.get(route.problemId),id:route.problemId,name:details.get(route.problemId)?.name??route.name??t('Unnamed problem'),
    number:route.number,...(route.label!==undefined?{label:route.label}:{}),color:route.color,grade:route.grade,
    onOpen:details.get(route.problemId)?.onOpen??(onProblem?()=>onProblem(route.problemId):undefined),
    notice:!route.labelDrawn?<><Typography.Text type="secondary">{t('Route line not drawn')}</Typography.Text>{details.get(route.problemId)?.notice}</>:details.get(route.problemId)?.notice,
  }));
  const shown=new Set(rows.map(row=>row.id));
  for(const problem of problems)if(!shown.has(problem.id))rows.push({...problem,color:problem.color??'#ff00e3'});
  return <figure className="rockexplorer-topo">
    {url?<Image src={url} alt={alt} className="boulder-photo" referrerPolicy="no-referrer" onError={()=>setFailed(true)} preview={{mask:t('Open large viewer')}}/>:
      !error?<Skeleton.Image active/>:null}
    {/* The retry sits under the message: beside it, a long translated label squeezed the text to one letter per line on phones. */}
    {error||failed?<Alert type="warning" message={t('Preview unavailable')} description={<>{error?<div>{error}</div>:null}
      {onRetry?<Button size="small" style={{marginTop:8}} onClick={()=>{setFailed(false);onRetry();}}>{t('Retry preview')}</Button>:null}</>}/>:null}
    {pending?<Typography.Text type="secondary">{t('Updating preview…')}</Typography.Text>:null}
    {actions?<div className="rockexplorer-topo-actions" role="group" aria-label={t('Photo actions')}>{actions}</div>:null}
    {rows.length?<figcaption><ol className="rockexplorer-topo-routes">{rows.map(row=><li key={row.id} value={row.number}>
      <ProblemDetails {...row}/>
    </li>)}</ol></figcaption>:null}
  </figure>;
}
