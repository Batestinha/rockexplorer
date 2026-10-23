import {useEffect,useState,type ReactNode} from 'react';
import {Alert,Button,Image,Skeleton,Space,Typography} from 'antd';
import type {TopoPresentation} from './model.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
export function TopoViewer({url,alt,presentation,pending=false,error,onRetry,actions,onProblem}: {
  url:string|undefined;alt:string;presentation?:TopoPresentation|undefined;pending?:boolean|undefined;
  error?:string|undefined;onRetry?:()=>void;actions?:ReactNode;onProblem?:(id:string)=>void;
}){
  const {t}=useExplorerLanguage();const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[url]);
  return <figure className="rockexplorer-topo">
    {url?<Image src={url} alt={alt} className="boulder-photo" referrerPolicy="no-referrer" onError={()=>setFailed(true)} preview={{mask:t('Open large viewer')}}/>:
      !error?<Skeleton.Image active/>:null}
    {error||failed?<Alert type="warning" message={t('Preview unavailable')} description={error} action={onRetry?<Button onClick={()=>{setFailed(false);onRetry();}}>{t('Retry preview')}</Button>:null}/>:null}
    {pending?<Typography.Text type="secondary">{t('Updating preview…')}</Typography.Text>:null}
    {presentation?<figcaption><ol className="rockexplorer-topo-routes">{[...presentation.routes].sort((a,b)=>a.number-b.number).map(route=><li key={route.problemId} value={route.number} data-problem-id={route.problemId}>
      <Space wrap><span className="rockexplorer-route-number" style={{borderColor:route.color}}>{route.number}</span>
        {onProblem?<Button type="link" onClick={()=>onProblem(route.problemId)}>{route.name??t('Unnamed problem')}</Button>:<span>{route.name??t('Unnamed problem')}</span>}{route.grade?<strong>{route.grade}</strong>:null}
        {!route.labelDrawn?<Typography.Text type="secondary">{t('Route line not drawn')}</Typography.Text>:null}</Space>
    </li>)}</ol></figcaption>:null}{actions}
  </figure>;
}
