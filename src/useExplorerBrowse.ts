import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {useBrowsePage} from './useBrowsePage.js';
import type {ExplorerDataSource,ExplorerListMode,ExplorerSort,ExplorerNode} from './model.js';
type Input={query:string;mode:ExplorerListMode;sort:ExplorerSort};
type Branch={nodes:readonly ExplorerNode[];nextCursor:string|null;pages:number};
/** Root pagination and inline child pages retain the same tree and scroll view.
 * At most two child requests run together, and hidden views stop fetching. */
export function useExplorerBrowse(source:ExplorerDataSource,input:Input,visible=true,refreshRevision=0){
  const load=useCallback(async(cursor:string|undefined,signal:AbortSignal)=>{
    const page=await source.browse({...input,...(cursor?{cursor}:{}),signal});return {items:[...page.nodes],nextCursor:page.nextCursor};
  },[source,input.query,input.mode,input.sort]);
  const root=useBrowsePage(load,true,visible,refreshRevision);
  const [branches,setBranches]=useState<ReadonlyMap<string,Branch>>(()=>new Map()),[error,setError]=useState<string>(),[busy,setBusy]=useState(false);
  const initializedExpansion=useRef(false);
  const [expandedIds,setExpandedIds]=useState<ReadonlySet<string>>(()=>new Set());
  const state=useRef(branches);state.current=branches;
  const failed=useRef(new Map<string,ExplorerNode>()),revalidate=useRef(new Set<string>());
  const requests=useRef(new Map<string,AbortController>()),queue=useRef(new Map<string,ExplorerNode>()),isVisible=useRef(visible);isVisible.current=visible;
  const drain=useRef<()=>void>(()=>{});
  const pump=useCallback(()=>{
    if(!isVisible.current)return;
    for(const [id,node] of queue.current){
      if(requests.current.size>=2)break;if(requests.current.has(id))continue;
      queue.current.delete(id);const previous=state.current.get(id),refresh=revalidate.current.has(id);if(previous?.nextCursor===null&&!refresh)continue;
      const controller=new AbortController();requests.current.set(id,controller);setBusy(true);setError(undefined);
      void (async()=>{
        let cursor=refresh?undefined:previous?.nextCursor??undefined,following:string|null=null;
        const nodes:ExplorerNode[]=[],seen=new Set<string>();let pages=0;
        do {
          const page=await source.browse({...input,parentId:id,...(cursor?{cursor}:{}),signal:controller.signal});
          if(controller.signal.aborted)return;
          if(page.nextCursor&&(page.nextCursor===cursor||seen.has(page.nextCursor)))throw Error('Browse pagination did not advance');
          nodes.push(...page.nodes);following=page.nextCursor;pages++;
          if(following)seen.add(following);cursor=following??undefined;
        }while(refresh&&following&&pages<(previous?.pages??1));
        const next=new Map(state.current).set(id,{nodes:refresh?nodes:[...(previous?.nodes??[]),...nodes],nextCursor:following,pages:refresh?pages:(previous?.pages??0)+pages});
        state.current=next;setBranches(next);revalidate.current.delete(id);failed.current.delete(id);
      })().catch(caught=>{if(!controller.signal.aborted){failed.current.set(id,node);setError(caught instanceof Error?caught.message:'List unavailable');}})
        .finally(()=>{if(requests.current.get(id)===controller)requests.current.delete(id);if(!controller.signal.aborted){setBusy(requests.current.size>0);drain.current();}});
    }
  },[source,input.query,input.mode,input.sort]);
  drain.current=pump;
  useEffect(()=>{
    failed.current.clear();revalidate.current.clear();initializedExpansion.current=false;setBranches(new Map());state.current=new Map();setExpandedIds(new Set());setError(undefined);
    return()=>{for(const controller of requests.current.values())controller.abort();requests.current.clear();queue.current.clear();};
  },[load]);
  const revision=useRef(refreshRevision);
  useEffect(()=>{
    if(revision.current===refreshRevision)return;revision.current=refreshRevision;
    for(const [id] of state.current){revalidate.current.add(id);queue.current.set(id,{id} as ExplorerNode);}
    pump();
  },[refreshRevision,pump]);
  useEffect(()=>{if(visible)pump();else{for(const controller of requests.current.values())controller.abort();requests.current.clear();setBusy(false);}},[visible,pump]);
  useEffect(()=>{if(!initializedExpansion.current&&root.items){initializedExpansion.current=true;
    setExpandedIds(new Set(root.items.flatMap(node=>node.path.slice(0,2).map(part=>part.id))));
  }},[root.items]);
  const loadChildren=(node:ExplorerNode)=>{
    setExpandedIds(current=>new Set([...current,...node.path.map(p=>p.id),node.id]));
    if(requests.current.has(node.id)||state.current.get(node.id)?.nextCursor===null)return;
    queue.current.set(node.id,node);pump();
  };
  const nodes=useMemo(()=>root.items?Array.from(new Map([...root.items,...[...branches.values()].flatMap(page=>page.nodes)].map(node=>[node.id,
    branches.get(node.id)?.nextCursor===null&&!branches.get(node.id)?.nodes.length?{...node,hasChildren:false}:node])).values()):undefined,[root.items,branches]);
  return {...root,nodes,error:root.error??error,loading:root.loading||busy,loadChildren,expandedIds,setExpandedIds,
    childHasMore:(id:string)=>Boolean(branches.get(id)?.nextCursor),retry:()=>{setError(undefined);if(root.error)root.retry();for(const [id,node] of failed.current)queue.current.set(id,node);pump();}};
}
