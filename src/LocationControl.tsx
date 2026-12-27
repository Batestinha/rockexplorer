import { Button } from "@topomare/ui";

import {LocateFixed,LoaderCircle} from 'lucide-react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import type {LocationStatus} from './map/map-location-service.js';
export function LocationControl({status,onClick,following}:{following?:boolean|undefined;status:LocationStatus|undefined;onClick:()=>void}){
  const {t}=useExplorerLanguage();
  const pressed=following??(status==='READY');
  const label=following!==undefined && (status==='READY'||following)
    ? following?'Stop following my location':'Follow my location'
    : status==='LOADING'?'Finding your location…':status==='DENIED'?'Location permission denied':
    status==='UNSUPPORTED'?'Location is not supported':status==='INSECURE'?'Location requires a secure connection':
    status==='UNAVAILABLE'?'Location is unavailable':status==='STALE'?'Waiting for a fresh location':
    status==='READY'?'Location active. Tap to recenter; tap again to turn it off.':'Show my location';
  return <><Button className="workspace-location-button" aria-label={t(label)} title={t(label)} aria-busy={status==='LOADING'} aria-pressed={pressed} variant={pressed?'primary':'default'} onClick={onClick} icon={status==='LOADING'?<LoaderCircle size={20} className="location-loading" aria-hidden="true"/>:<LocateFixed size={20} aria-hidden="true"/>} /><span className="sr-only" role="status" aria-live="polite">{t(label)}</span></>;
}
