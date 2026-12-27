import {z} from 'zod';
import {useEffect,useState} from 'react';
import type {LayerSpecification,Map as LibreMap} from 'maplibre-gl';
import {DISCIPLINES,parseMixKey} from './discipline-mix.js';
import {OUTDOOR_DIFFICULTIES,outdoorWayFacts} from './outdoor-presentation.js';
import {contextRoads,roadClass} from './road-classes.js';
import {landOverlayDefinition} from './land-overlays.js';
import {ROCK_TYPE_LEAVES} from './rock-types.js';
import {trailPresentation} from './presentation-registry.js';
import type {LegendLayer,LegendRamp,LegendStop} from './legend-layer.js';

export interface LegendViewport {
  seen:ReadonlySet<string>;
  available:ReadonlySet<string>;
  ramps:readonly LegendRamp[];
}
type Hit={layer:{id:string};properties:Record<string,unknown>};
const rocks=new Map(ROCK_TYPE_LEAVES.map(t=>[t.id,t]));
const publishedRamp=z.object({
  id:z.string(),title:z.string(),units:z.string().nullish(),
  legend:z.array(z.object({value:z.union([z.string(),z.number()]),color:z.string().regex(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i)})).min(1)
});

function addMix(seen:Set<string>,iconId:unknown){
  const mix=parseMixKey(String(iconId).split(':').at(-1)!);
  if(mix)for(const d of DISCIPLINES)if(mix[d]>0)seen.add('mix:'+d);
}

/** Only registered paint layers participate. Read properties, never geometries.
 * A layer can be available to switch back on even when no features are drawn. */
export function resolveLegend(layers:readonly LayerSpecification[],zoom:number,query:(ids:string[])=>readonly Hit[],markers:readonly DOMStringMap[]=[]):LegendViewport{
  const seen=new Set<string>(),available=new Set<string>(),active=new Map<string,LegendLayer>();
  for(const marker of markers){
    if(marker.legend==='obsolete-access')seen.add('obsolete-access');
    if(marker.legend==='unknown-position'){seen.add('unknown-position');addMix(seen,marker.marker);}
  }
  const ramps=new Map<string,LegendRamp>();
  const categories=new Map<string,Map<string,LegendStop>>();
  for(const layer of layers){
    const entry=(layer.metadata as {'rockexplorer:legend'?:LegendLayer}|undefined)?.['rockexplorer:legend'];
    if(!entry)continue;
    if(typeof entry==='string')available.add(entry);
    if(layer.layout?.visibility==='none'||zoom<(layer.minzoom??0)||zoom>=(layer.maxzoom??Infinity))continue;
    if(layer.type==='raster'&&layer.paint?.['raster-opacity']===0||
       layer.type==='fill'&&layer.paint?.['fill-opacity']===0)continue;
    if(typeof entry==='object'&&'ramp' in entry){
      const parsed=publishedRamp.safeParse(entry.ramp);
      if(parsed.success)ramps.set(parsed.data.id,parsed.data);
    }else active.set(layer.id,entry);
  }
  for(const hit of active.size?query([...active.keys()]):[]){
    const entry=active.get(hit.layer.id),p=hit.properties;
    if(!entry)continue;
    if(typeof entry==='object'){
      if('texture' in entry){seen.add('texture:'+entry.texture);continue;}
      if('classes' in entry){
        const {id,classes}=entry;
        seen.add(id+':'+(Object.hasOwn(classes,String(p.state))?p.state:'other'));
        continue;
      }
      if(!('overlay' in entry))continue;
      const {overlay:id,title,key,color}=entry;
      let stops=categories.get(id);
      if(!stops){stops=new Map();categories.set(id,stops);ramps.set(id,{id,title,legend:[]});}
      const land=landOverlayDefinition(key);
      if(land){
        const tag=String(p.category??'UNKNOWN');
        const category=Object.hasOwn(land.colors,tag)?tag:'UNKNOWN';
        stops.set(category,{value:(land.labels as Record<string,string>)[category]!,color:(land.colors as Record<string,string>)[category]!});
      }else if(key==='geology.rock-types'){
        for(const type of String(p.rockTypeIds??'').split(',')){
          const rock=rocks.get(type);
          if(rock)stops.set(type,{value:rock.name,color:rock.color??'#969b99'});
        }
      }else stops.set(key,{value:title,color});
      continue;
    }
    switch(entry){
      case 'road':case 'context-road':{
        const highway=entry==='road'?p.highway:p.kind_detail??contextRoads[p.kind as keyof typeof contextRoads];
        seen.add('road:'+roadClass(highway).id);
        if(entry==='road')seen.add('surface:'+outdoorWayFacts(p).edge);
        break;
      }
      case 'trail':case 'authored':{
        const grade=OUTDOOR_DIFFICULTIES.find(d=>entry==='trail'?d.tag===p.sac_scale:'T'+d.grade===p.difficulty);
        seen.add('grade:'+(grade?.tag??'unrated'));
        if(entry==='trail')seen.add('visibility:'+outdoorWayFacts(p).visibility);
        else seen.add('authored');
        break;
      }
      case 'legacy-trail':seen.add('legacy:'+(Object.hasOwn(trailPresentation,String(p.trailClass))?p.trailClass:'PATH'));break;
      case 'water':seen.add(p.intermittent==='yes'||p.seasonal!=null&&p.seasonal!=='no'?'seasonal':'water');break;
      case 'marker':{
        addMix(seen,p.iconId);
        if(p.nodeKind==='COUNT_GROUP'||['AREA','REGION','SECTOR'].includes(String(p.kind)))seen.add('container');
        if(p.placeArtwork==='GUIDE_WHEREABOUTS')seen.add('search:GUIDE_WHEREABOUTS');
        break;
      }
      case 'access':
        if(p.obsolete)seen.add('obsolete-access');
        else {if(p.preferred)seen.add('preferred');if(p.connector)seen.add('connector');}
        break;
      case 'footprint':
        if(p.obsolete)seen.add('obsolete-outline');
        else seen.add('boundary:'+p.kind);
        if(p.sketch)seen.add('outline');
        break;
      case 'lead':{
        const kind=p.count?'cluster':p.busted?'busted-lead':'lead';
        seen.add(kind+':'+(p.artwork??'LEAD'));
        break;
      }
      case 'search':seen.add(p.target?(p.busted?'busted-search:':'search:')+p.target+'_SEARCH_AREA':'search:group');break;
      default:seen.add(entry);
    }
  }
  for(const entry of active.values())if(typeof entry==='object'&&'classes' in entry){
    const {id,title,classes}=entry;
    ramps.set(id,{id,title,legend:Object.entries(classes).filter(([key])=>seen.has(id+':'+key)).map(([,stop])=>stop)});
  }
  for(const [id,stops] of categories)ramps.set(id,{...ramps.get(id)!,legend:[...stops].sort(([a],[b])=>a.localeCompare(b)).map(([,stop])=>stop)});
  return {seen,available,ramps:[...ramps.values()].filter(r=>r.legend.length).sort((a,b)=>a.id.localeCompare(b.id))};
}

/** MapLibre DOM markers don't appear in queryRenderedFeatures. Only sample
 * explicitly annotated markers that intersect the map. */
function visibleMarkers(host:HTMLElement){
  const box=host.getBoundingClientRect();
  return [...host.querySelectorAll<HTMLElement>('[data-legend]')].filter(el=>{
    const r=el.getBoundingClientRect();
    return r.width&&r.height&&r.right>box.left&&r.left<box.right&&r.bottom>box.top&&r.top<box.bottom;
  }).map(el=>el.dataset);
}
export function observeLegend(map:LibreMap,notify:(view:LegendViewport)=>void){
  const host=map.getCanvasContainer();
  let timer:ReturnType<typeof setTimeout>|undefined,last='';
  const refresh=()=>{
    timer=undefined;
    if(map.isMoving())return;
    const layers=map.getStyle()?.layers;
    if(!layers)return;
    const view=resolveLegend(layers,map.getZoom(),layers=>map.queryRenderedFeatures({layers}),visibleMarkers(host));
    const key=JSON.stringify([[...view.seen].sort(),[...view.available].sort(),view.ramps]);
    if(key!==last){last=key;notify(view);}
  };
  const schedule=()=>{timer??=setTimeout(refresh,150);};
  const observer=new MutationObserver(schedule);
  observer.observe(host,{childList:true,subtree:true,attributeFilter:['data-legend']});
  const events=['moveend','idle','styledata','sourcedata','resize'] as const;
  for(const event of events)map.on(event,schedule);
  schedule();
  return ()=>{observer.disconnect();clearTimeout(timer);for(const event of events)map.off(event,schedule);};
}
const emptyLegend:LegendViewport={seen:new Set(),available:new Set(),ramps:[]};
export function useLegendViewport(map:LibreMap|undefined,open:boolean){
  const [view,setView]=useState<LegendViewport>();
  useEffect(()=>{
    setView(undefined);
    if(open&&map)return observeLegend(map,setView);
  },[map,open]);
  return view??emptyLegend;
}
