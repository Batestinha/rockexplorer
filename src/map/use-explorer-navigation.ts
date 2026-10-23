import {useEffect,useMemo,useState} from 'react';
import {NavigationController,type NavigationProvider,type NavigationState} from './navigation-controller.js';
import type {NavigationRequest,NavigationCore} from './navigation-types.js';
import type {MapLocationService} from './map-location-service.js';
/** Transports and offline stores belong to the app. Planner and guidance state are shared. */
export function useExplorerNavigation(provider:NavigationProvider,core:NavigationCore,actorId?:string,location?:MapLocationService){
  const [state,setState]=useState<NavigationState>({phase:'IDLE',pending:false,follow:false});
  const [origin,setOrigin]=useState<[number,number]>(),[destination,setDestination]=useState<[number,number]>();
  const [mode,setMode]=useState<NavigationRequest['mode']>('walking');
  const controller=useMemo(()=>new NavigationController(provider,setState,location?.geolocation,core),[provider,core,actorId,location]);
  useEffect(()=>{controller.stop();setOrigin(undefined);setDestination(undefined);return()=>controller.stop();},[controller]);
  return {state,controller,origin,setOrigin:(value:[number,number])=>{controller.stop();setOrigin(value);},
    destination,setDestination:(value:[number,number])=>{controller.stop();setDestination(value);},mode,
    setMode:(value:NavigationRequest['mode'])=>{controller.stop();setMode(value);}};
}
