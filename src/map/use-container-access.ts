import {useCallback,useEffect,useMemo,useRef,useState} from 'react';

/** Only open containers are requested. Two workers, cancellation and a bounded
 * session cache prevent camera changes from creating request storms. */
export function useContainerAccess<T>(ids:readonly string[],load:(id:string,signal:AbortSignal)=>Promise<T>,revision:unknown){
  const cache=useRef(new Map<string,{value:T;revision:unknown}>()),loader=useRef(load),[version,setVersion]=useState(0),[failed,setFailed]=useState<string[]>([]);
  loader.current=load;
  const key=JSON.stringify([...new Set(ids)].sort());
  useEffect(()=>{
    const wanted=JSON.parse(key) as string[],current=new Set(wanted),controller=new AbortController();setFailed([]);
    for(const id of cache.current.keys())if(cache.current.size>64&&!current.has(id))cache.current.delete(id);
    const missing=wanted.filter(id=>!cache.current.has(id)||cache.current.get(id)!.revision!==revision);
    let cursor=0;
    const worker=async()=>{
      while(!controller.signal.aborted&&cursor<missing.length){const id=missing[cursor++]!;
        try{const value=await loader.current(id,controller.signal);if(controller.signal.aborted)return;
          cache.current.set(id,{value,revision});setVersion(n=>n+1);
        }catch{if(!controller.signal.aborted){cache.current.delete(id);setFailed(ids=>[...ids,id]);setVersion(n=>n+1);}}
      }
    };
    // A continuous gesture does not start loads for transient camera frames.
    const timer=setTimeout(()=>{void worker();void worker();},100);
    return()=>{clearTimeout(timer);controller.abort();};
  },[key,revision]);
  const values=useMemo(()=>(JSON.parse(key) as string[]).flatMap(id=>{const entry=cache.current.get(id);return entry?[entry.value]:[];}),[key,version]);
  const update=useCallback((id:string,value:T)=>{cache.current.set(id,{value,revision});setVersion(n=>n+1);},[revision]);
  return {values,failed,update};
}
