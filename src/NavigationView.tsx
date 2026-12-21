import { Alert, Button } from "@topomare/ui";

import {Flag,LocateFixed,Map as MapIcon,Volume2,VolumeX,X} from 'lucide-react';
import {ManeuverIcon,distanceLabel} from './NavigationPanel.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import type {useExplorerNavigation} from './map/use-explorer-navigation.js';

/** Turn-by-turn guidance over the map: the next maneuver and what follows it at
 * the top, progress and the Recenter, Overview, voice and Stop actions at the
 * bottom. Both bands carry `data-navigation-inset`, which the follow camera reads
 * so the position puck rides in the uncovered lower third. In immersive mode the
 * application hides its own chrome around this view. */
export function NavigationView({navigation,immersive=false}:{navigation:ReturnType<typeof useExplorerNavigation>;immersive?:boolean}){
  const {t,dateLocale}=useExplorerLanguage(),{state,controller}=navigation;
  if(state.phase!=='NAVIGATING'&&state.phase!=='ARRIVED')return null;
  const arrived=state.phase==='ARRIVED',tracking=state.locationStatus==='TRACKING';
  const eta=state.progress?new Date(Date.now()+state.progress.durationRemaining*1000).toLocaleTimeString(dateLocale,{hour:'2-digit',minute:'2-digit'}):undefined;
  const instruction=arrived?t('You have arrived'):tracking?state.maneuver?.text??state.instruction??'':state.locationStatus==='APPROXIMATE'?t('Showing your approximate location'):t('Waiting for a fresh location');
  return <div className="rockexplorer-navigation-view" data-phase={state.phase} data-immersive={immersive?'true':undefined}>
    <section className="navigation-banner-wrap" data-navigation-inset="top" aria-label={t('Guidance')}>
      <div className="navigation-banner" role="status" aria-live="polite">
        <span className="navigation-banner-arrow">{arrived||tracking?<ManeuverIcon maneuver={arrived?{type:'arrive'}:state.maneuver} size={40}/>:<LocateFixed size={36} aria-hidden="true"/>}</span>
        <div className="navigation-banner-text">
          {tracking&&!arrived&&state.progress?<strong className="navigation-banner-distance">{distanceLabel(state.progress.distanceToNextManeuver)}</strong>:null}
          <p className="navigation-banner-instruction">{instruction}</p>
          {tracking&&!arrived&&state.secondary?<p className="navigation-banner-secondary">{state.secondary}</p>:null}
        </div>
      </div>
      {tracking&&!arrived&&state.then?.text?<div className="navigation-banner-then"><small>{t('Then')}</small><ManeuverIcon maneuver={state.then} size={18}/><span>{state.then.text}</span></div>:null}
      {state.pending?<p className="navigation-notice" role="status">{t('Recalculating route…')}</p>:null}
      {state.error?<Alert className="navigation-notice" tone="warning" withIcon role="alert" title={t(state.error)} />:null}
      {state.voiceAvailable===false?<Alert className="navigation-notice" tone="info" withIcon title={t('A voice for this language is unavailable. Follow the on-screen instructions.')} />:null}
      {!arrived&&state.locationStatus==='APPROXIMATE'?<p className="navigation-notice">{t('Enable precise location for this browser and move to open sky for turn-by-turn guidance.')}</p>:null}
    </section>
    <section className="navigation-bar" data-navigation-inset="bottom" aria-label={t('Route progress')}>
      <div className="navigation-bar-summary">
        {state.progress&&!arrived?<><strong>{distanceLabel(state.progress.distanceRemaining)}</strong><span>{Math.ceil(state.progress.durationRemaining/60)} min</span>{eta?<span>{t('Arrival {time}',{time:eta})}</span>:null}</>
          :arrived?<strong>{t('You have arrived')}</strong>
          :<span>{state.horizontalAccuracy!==undefined?t('Location accuracy: about {metres} m',{metres:Math.ceil(state.horizontalAccuracy)}):t('Waiting for a fresh location')}</span>}
      </div>
      <div className="navigation-bar-actions">
        {!arrived?state.follow?<Button icon={<MapIcon size={18} aria-hidden="true"/>} aria-label={t('Overview')} title={t('Overview')} disabled={!state.route} onClick={()=>controller.overview()} />
          :<Button variant="primary" icon={<LocateFixed size={18} aria-hidden="true"/>} aria-label={t('Recenter')} title={t('Recenter')} disabled={!state.position} onClick={()=>controller.follow(true)} />:null}
        {!arrived?<Button icon={state.voice?<Volume2 size={18} aria-hidden="true"/>:<VolumeX size={18} aria-hidden="true"/>} aria-pressed={Boolean(state.voice)} aria-label={t('Spoken instructions')} title={t('Spoken instructions')} onClick={()=>controller.setVoice(!state.voice)} />:null}
        <Button destructive={!arrived} variant={arrived?'primary':'default'} icon={arrived?<Flag size={18} aria-hidden="true"/>:<X size={18} aria-hidden="true"/>} onClick={()=>controller.stop()}>{t(arrived?'Done':'Stop navigation')}</Button>
      </div>
    </section>
  </div>;
}
