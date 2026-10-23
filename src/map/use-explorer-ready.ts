import {useEffect,useState} from 'react';
import {afterExplorerReady} from './offline-preparation.js';
import {explorerHasUsefulMap} from './performance.js';
export function useExplorerReady(immediate=false){
  const [ready,setReady]=useState(explorerHasUsefulMap);
  useEffect(()=>afterExplorerReady(()=>setReady(true)),[]);
  return immediate||ready;
}
