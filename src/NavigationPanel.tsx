import { Card, Alert, Button, Segmented, Switch } from "@topomare/ui";
import {useEffect,useState,type ReactNode} from 'react';

import {ArrowLeft,ArrowRight,ArrowUp,ArrowUpDown,ArrowUpLeft,ArrowUpRight,Bike,Car,Clock,CornerUpLeft,CornerUpRight,Flag,Footprints,LocateFixed,MapPin,Merge,RotateCw,Search,Split,Undo2,X} from 'lucide-react';
type GeographicSearchEntry={location:{coordinates:[number,number]}};
import type {useExplorerNavigation as useNavigation} from './map/use-explorer-navigation.js';
import type {NavigationState} from './map/navigation-controller.js';
import {useExplorerLanguage as useLanguage} from './ExplorerProvider.js';

export type RoutePickTarget='origin'|'destination';
type Coordinate=[number,number];

/** A turn arrow for Ferrostar's maneuver type and direction. */
export function ManeuverIcon({maneuver,size=28}:{maneuver:NavigationState['maneuver'];size?:number}){
  const props={size,'aria-hidden':true} as const,{type,modifier}=maneuver??{};
  if(type==='arrive')return <Flag {...props}/>;
  if(type?.includes('roundabout')||type?.includes('rotary'))return <RotateCw {...props}/>;
  if(type==='merge')return <Merge {...props}/>;
  if(type==='fork')return <Split {...props}/>;
  switch(modifier){
    case 'uturn':return <Undo2 {...props}/>;
    case 'sharp left':return <ArrowLeft {...props}/>;
    case 'left':return <CornerUpLeft {...props}/>;
    case 'slight left':return <ArrowUpLeft {...props}/>;
    case 'slight right':return <ArrowUpRight {...props}/>;
    case 'right':return <CornerUpRight {...props}/>;
    case 'sharp right':return <ArrowRight {...props}/>;
    default:return <ArrowUp {...props}/>;
  }
}
const coordinateLabel=(value:Coordinate)=>`${value[1].toFixed(5)}, ${value[0].toFixed(5)}`;
export const distanceLabel=(metres:number)=>metres<1000?`${Math.round(metres)} m`:`${(metres/1000).toFixed(1)} km`;

/** Route planner and guidance. The map toolbar's Route tool is the only way in. */
export function NavigationPanel({navigation,searchSelection,open:requestedOpen,onOpenChange,picking,onPick}:{navigation:ReturnType<typeof useNavigation>;
  searchSelection?:GeographicSearchEntry|undefined;open?:boolean;onOpenChange?:(open:boolean)=>void;
  /** The endpoint the next map tap will set, while picking on the map. */picking?:RoutePickTarget|undefined;onPick?:(target:RoutePickTarget|undefined)=>void}){
  const {t,language}=useLanguage(),[voice,setVoice]=useState(false),[error,setError]=useState<string>(),[locating,setLocating]=useState(false);
  const {state,controller,origin,destination,mode,setMode}=navigation;
  const guiding=state.phase==='NAVIGATING',[openState,setOpenState]=useState(false);
  const open=requestedOpen??openState,setOpen=(value:boolean)=>{setOpenState(value);if(value!==open)onOpenChange?.(value);if(!value)onPick?.(undefined);};
  useEffect(()=>{if(origin||destination)setOpen(true);},[origin,destination]);
  // Guidance is NavigationView's; the planner returns once navigation stops.
  if(!open||guiding||state.phase==='ARRIVED')return null;
  const useMyLocation=()=>{setLocating(true);navigator.geolocation.getCurrentPosition(position=>{setLocating(false);controller.stop();
    navigation.setOrigin([position.coords.longitude,position.coords.latitude]);setError(undefined);},()=>{setLocating(false);setError(t('Location is unavailable'));},
    {enableHighAccuracy:true,maximumAge:0,timeout:20_000});};
  const swap=()=>{const [from,to]=[origin,destination];controller.stop();if(to)navigation.setOrigin(to);if(from)navigation.setDestination(from);};
  const endpoint=(target:RoutePickTarget,value:Coordinate|undefined,actions:ReactNode)=><li className="route-endpoint" data-endpoint={target}>
    <span className="route-endpoint-dot" aria-hidden="true"/>
    <div><small>{t(target==='origin'?'Start':'Destination')}</small>
      <span className="route-endpoint-value">{picking===target?t('Tap the map to choose this point'):value?coordinateLabel(value):t('Not selected')}</span>
      <div className="route-endpoint-actions">{actions}
        <Button size="small" icon={<MapPin size={14}/>} aria-pressed={picking===target} variant={picking===target?'primary':'default'} onClick={()=>onPick?.(picking===target?undefined:target)}>{t(picking===target?'Cancel':'Choose on map')}</Button></div></div></li>;
  const steps=state.route?.steps??[];
  return <Card bodyStyle={{padding:0}} variant="filled" role="region" className="rockdev-navigation-panel" data-phase={state.phase} aria-label={t('Route planner')}>
    <div className="navigation-panel-heading"><strong>{t('Route planner')}</strong>
      <Button variant="text" size="small" icon={<X size={16}/>} aria-label={t('Close route')} onClick={()=>setOpen(false)} /></div>
    <div className="navigation-panel-content">
    {<>
      <div className="route-endpoints-wrap"><ol className="route-endpoints">
        {endpoint('origin',origin,<Button size="small" icon={<LocateFixed size={14}/>} busy={locating} onClick={useMyLocation}>{t('Start from my location')}</Button>)}
        {endpoint('destination',destination,searchSelection?<Button size="small" icon={<Search size={14}/>} onClick={()=>{controller.stop();navigation.setDestination(searchSelection.location.coordinates);}}>{t('Route to search result')}</Button>:null)}
      </ol>
      <Button className="route-swap" variant="text" size="small" icon={<ArrowUpDown size={16}/>} aria-label={t('Swap start and destination')} disabled={!origin&&!destination} onClick={swap} /></div>
      <Segmented block aria-label={t('Travel mode')} value={mode} onChange={value=>{controller.stop();setMode(value as typeof mode);}} options={[
        {value:'walking',label:<span className="route-mode"><Footprints size={16} aria-hidden="true"/>{t('Walking')}</span>},
        {value:'cycling',label:<span className="route-mode"><Bike size={16} aria-hidden="true"/>{t('Cycling')}</span>},
        {value:'car',label:<span className="route-mode"><Car size={16} aria-hidden="true"/>{t('Car')}</span>}]} />
      <Button fullWidth variant={state.phase==='PREVIEW'?'default':'primary'} disabled={!origin||!destination||state.pending} busy={state.pending} onClick={()=>void controller.preview({origin:origin!,destination:destination!,mode,language:language==='pt'?'pt-PT':'en-US'})}>{t('Calculate route')}</Button>
      {state.route&&state.phase==='PREVIEW'?<div className="route-preview">
        <div className="route-summary"><strong>{distanceLabel(state.route.distance)}</strong>
          <span><Clock size={14} aria-hidden="true"/>{Math.ceil(steps.reduce((n,step)=>n+step.duration,0)/60)} min</span></div>
        {steps.length?<details className="route-steps"><summary>{t('{count} instructions',{count:steps.length})}</summary>
          <ol>{steps.map((step,index)=>{const c=step.visualInstructions[0]?.primaryContent;
            return <li key={index}><ManeuverIcon size={18} maneuver={c?{type:c.maneuverType,modifier:c.maneuverModifier}:undefined}/>
            <span>{c?.text??step.instruction}</span><small>{distanceLabel(step.distance)}</small></li>;})}</ol></details>:null}
        <label className="route-voice"><Switch size="small" checked={voice} onChange={setVoice} aria-label={t('Spoken instructions')} />{t('Spoken instructions')}</label>
        <Button fullWidth variant="primary" size="large" onClick={()=>controller.start(voice)}>{t('Start navigation')}</Button>
      </div>:null}
    </>}
    {state.phase!=='IDLE'||state.pending?<Button fullWidth onClick={()=>controller.stop()}>{t(state.pending?'Cancel':'Clear route')}</Button>:null}
    {state.error||error?<Alert tone="warning" withIcon role="alert" title={t(state.error??error!)} />:null}
    </div>
  </Card>;
}
