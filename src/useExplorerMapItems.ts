import {useEffect,useRef,useState} from 'react';
/** Loads what the map shows. Search text filters the list and the results panel
 * only: the map keeps every place in view, so a loader never receives the query
 * and its dependencies never include it. Kind, source and bounds filters still apply. */
export type ExplorerMapLoad<T>=(input:{signal:AbortSignal})=>Promise<{items:readonly T[];total:number}>;
export type ExplorerMapItems<T>={items:readonly T[];notice:string;loading:boolean};
export type ExplorerMapMessages={partial:string;unavailable:string};
/** One load: items, plus the notice the map shows when it could not get them all. */
export async function loadExplorerMapItems<T>(load:ExplorerMapLoad<T>,signal:AbortSignal,messages:ExplorerMapMessages):Promise<{items:readonly T[];notice:string}|undefined>{
  try{const page=await load({signal});if(signal.aborted)return undefined;return {items:page.items,notice:page.total>page.items.length?messages.partial:''};}
  catch{if(signal.aborted)return undefined;return {items:[],notice:messages.unavailable};}
}
/** `deps` are the filters the map follows; the search query must not be one of them. */
export function useExplorerMapItems<T>(load:ExplorerMapLoad<T>|undefined,deps:readonly unknown[],messages:ExplorerMapMessages):ExplorerMapItems<T>{
  const [state,setState]=useState<ExplorerMapItems<T>>({items:[],notice:'',loading:false});
  const latest=useRef({load,messages});latest.current={load,messages};
  useEffect(()=>{
    const {load,messages}=latest.current;if(!load){setState({items:[],notice:'',loading:false});return;}
    const controller=new AbortController();setState(current=>({...current,loading:true}));
    void loadExplorerMapItems(load,controller.signal,messages).then(result=>{if(result)setState({...result,loading:false});});
    return()=>controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },deps);
  return state;
}
