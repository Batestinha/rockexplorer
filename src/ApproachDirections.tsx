import { Button } from "@topomare/ui";
import {useEffect,useState} from 'react';

import {useExplorerLanguage} from './ExplorerProvider.js';
import {approachMetres} from './climbing/approach-network.js';
import type {GuideWalk} from './climbing/guide-walk.js';
const labels={FOLLOW:'Follow the path',LEFT:'Turn left',RIGHT:'Turn right',ESTIMATED:'Estimated connector',UNVERIFIED:'Unverified'};
/** A Valhalla-routed leg is a walking path from OpenStreetMap; a definite no-route connector reads "Unverified". */
export function walkLegLabel(t:(text:string)=>string,step:GuideWalk['legs'][number]){
  return step.basis==='OSM_VALHALLA'?`${t(labels[step.instruction])} · ${t('Walking path from OpenStreetMap via Valhalla')}`:t(labels[step.instruction]);
}
export function ApproachDirections({walk}:{walk:GuideWalk}){
  const {t}=useExplorerLanguage(),[leg,setLeg]=useState<number|null>(null),[locationError,setLocationError]=useState(false);
  useEffect(()=>{setLeg(null);setLocationError(false);},[walk]);
  useEffect(()=>{
    if(leg===null||leg>=walk.legs.length||!navigator.geolocation)return;
    const end=walk.coordinates[walk.legs[leg]!.to]!;
    const watch=navigator.geolocation.watchPosition(fix=>{
      if(Date.now()-fix.timestamp>30000||fix.coords.accuracy>25)return;
      if(approachMetres([fix.coords.longitude,fix.coords.latitude],end)<=Math.max(5,fix.coords.accuracy))
        setLeg(index=>index===leg?leg+1:index);
    },()=>setLocationError(true),{enableHighAccuracy:true,maximumAge:5000});
    return ()=>navigator.geolocation.clearWatch(watch);
  },[walk,leg]);
  return <details><summary>{t('Walking directions')}</summary><ol>{walk.legs.map((step,i)=>
    <li key={step.from} aria-current={leg===i?'step':undefined}>{walkLegLabel(t,step)} · {Math.round(step.metres)} m</li>)}</ol>
    {leg===null?<Button onClick={()=>setLeg(0)}>{t('Start walking directions')}</Button>:<>
      <p aria-live="polite">{leg<walk.legs.length?walkLegLabel(t,walk.legs[leg]!):t('End of recorded walk')}</p>
      {locationError?<p>{t('Location unavailable')}</p>:null}
      {leg<walk.legs.length?<Button onClick={()=>setLeg(leg+1)}>{t('Next step')}</Button>:null}
      <Button onClick={()=>setLeg(null)}>{t('Stop guidance')}</Button></>}
  </details>;
}

