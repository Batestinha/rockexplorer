import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {MapLocationService,type LocationFix} from './map-location-service.js';
export type LocationRecenterRequest={revision:number;fix:LocationFix};
export function useMapLocation(active:boolean,actorId:string|undefined,automatic=false){
  const source=useMemo(()=>new MapLocationService(),[actorId]);
  const [following,setFollowing]=useState(false);
  const [enabled,setEnabled]=useState(automatic),[recenter,setRecenter]=useState<LocationRecenterRequest>();
  const pending=useRef(false),revision=useRef(0),owner=useRef<ReturnType<MapLocationService['acquire']>|undefined>(undefined);
  const lifetimes=useRef(new Map<MapLocationService,object>());
  const status=useSyncExternalStore(source.subscribeStatus,source.getStatus,source.getStatus);
  useEffect(()=>{
    const lifetime={};lifetimes.current.set(source,lifetime);
    setEnabled(automatic);setFollowing(false);setRecenter(undefined);pending.current=false;
    // StrictMode replays effects with the same source. Consumer cleanup is
    // synchronous; defer final disposal so a replay can retain that source.
    return()=>{queueMicrotask(()=>{if(lifetimes.current.get(source)===lifetime){source.dispose();lifetimes.current.delete(source);}});};
  },[source,automatic]);
  useEffect(()=>{
    if(!enabled)return;
    const consumer=source.acquire(active&&document.visibilityState!=='hidden');owner.current=consumer;
    const visibility=()=>consumer.setActive(active&&document.visibilityState!=='hidden');document.addEventListener('visibilitychange',visibility);
    return()=>{document.removeEventListener('visibilitychange',visibility);consumer.release();owner.current=undefined;};
  },[source,enabled,active]);
  // Only fresh position fixes can move the camera. Compass notifications reuse the same fix.
  useEffect(()=>{
    if(!automatic||!active||!following)return;
    let last:LocationFix|undefined;
    const update=()=>{
      const {status,fix}=source.getSnapshot();
      if(status==='DENIED'||status==='INSECURE'||status==='UNSUPPORTED'){setFollowing(false);setRecenter(undefined);return;}
      if(status!=='READY'||!fix||last===fix||document.hidden||Date.now()-fix.timestamp>30_000)return;
      last=fix;setRecenter({revision:++revision.current,fix});
    };
    update();return source.subscribe(update);
  },[source,automatic,active,following]);
  const stopFollowing=useCallback(()=>{setFollowing(false);setRecenter(undefined);},[]);
  useEffect(()=>source.subscribe(()=>{
    if(!pending.current)return;const snapshot=source.getSnapshot();
    if(snapshot.status==='READY'&&snapshot.fix){pending.current=false;setRecenter({revision:++revision.current,fix:snapshot.fix});}
    if(['DENIED','UNAVAILABLE','UNSUPPORTED','INSECURE'].includes(snapshot.status))pending.current=false;
  }),[source]);
  const locate=useCallback(()=>{
    void source.requestCompassAccess();setEnabled(true);
    if(automatic){setFollowing(true);source.retry();return;}
    const snapshot=source.getSnapshot();
    if(snapshot.fix&&snapshot.status==='READY'&&Date.now()-snapshot.fix.timestamp<=30_000){pending.current=false;setRecenter({revision:++revision.current,fix:snapshot.fix});}
    else {pending.current=true;owner.current?.setActive(true);source.retry();}
  },[source,automatic]);
  const toggle=useCallback((value:boolean)=>{if(value)locate();else{pending.current=false;setEnabled(false);}},[locate]);
  return {source,enabled,status,recenter,locate,toggle,following,stopFollowing};
}
