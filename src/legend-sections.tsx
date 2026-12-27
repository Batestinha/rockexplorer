import { BodyParagraph, Switch } from "@topomare/ui";
import {LegendHelp} from './LegendHelp.js';
import {localRoad,roadClasses,roadCasingWidth} from './map/road-classes.js';
import type {LegendViewport} from './map/legend-viewport.js';
import type {LegendRamp} from './map/legend-layer.js';

import {type ReactNode} from 'react';
import {OSM_ROAD_CASING} from './map/osm-roads.js';
import {OUTDOOR_DIFFICULTIES,OUTDOOR_LANDSCAPES,OUTDOOR_NEUTRAL,OUTDOOR_VIA_FERRATA,OUTDOOR_VISIBILITY,OUTDOOR_OFFICIAL_ROUTE,OUTDOOR_WAY_COLORS} from './map/vocabulary.js';
import {trailPresentation} from './map/presentation-registry.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {ParkingPinSymbol} from './PlaceSymbol.js';
import {OUTDOOR_LINE_HALO,OUTDOOR_SURFACE_DASH,OUTDOOR_WATER,OUTDOOR_AUTHORED_DASH} from './map/vocabulary.js';
export interface LegendToggle {checked:boolean;onChange:(checked:boolean)=>void}
export interface LegendGroup {key:string;title:string;body:ReactNode;help?:string|undefined;toggle?:LegendToggle|undefined}
export interface ExplorerLegendContent {
  objects?:ReactNode;
  /** Sections an application adds before the paths, and after the map's own sections. */
  groups?:readonly LegendGroup[];lateGroups?:readonly LegendGroup[];
  /** With a toggle, a section stays in the legend while off, so it can be turned back on. */
  trailsToggle?:LegendToggle|undefined;roadsToggle?:LegendToggle|undefined;
  /** Static key for callers without a live map. A viewport takes precedence. */
  approaches?:boolean;osmTrails?:boolean;rockdevTrails?:boolean;roads?:boolean;viaFerratas?:boolean;officialRoutes?:boolean;
  outdoor?:boolean;pois?:boolean;rasters?:readonly LegendRamp[];viewport?:LegendViewport|undefined;
}
export function OfficialRouteSwatch(){return pathLine(OUTDOOR_OFFICIAL_ROUTE.color,OUTDOOR_OFFICIAL_ROUTE.dash);}
// SAC hiking scale, abridged from the Swiss Alpine Club definitions.
const sacDefinitions:Record<number,string>={
  1:'Well-trodden path, flat or gently sloped; little risk of falling.',
  2:'Continuous path, steep in places; some risk of falling. Sure-footedness helps.',
  3:'Exposed passages may need hands for balance; sure-footedness required.',
  4:'Path not always visible; hands needed in places; some exposure.',
  5:'Often pathless; easy climbing passages and real exposure.',
  6:'Mostly pathless; climbing up to grade II and very exposed.',
};
const line=(color:string,dash?:string,width=3)=><svg width="58" height="16" viewBox="0 0 58 16" aria-hidden="true"><path d="M0 8H58" stroke={color} strokeWidth={width} {...(dash?{strokeDasharray:dash}:{})}/></svg>;
const pathLine=(color:string,dash:readonly number[]=OUTDOOR_VISIBILITY.unknown)=><svg width="58" height="16" viewBox="0 0 58 16" aria-hidden="true">
  <path d="M0 8H58" stroke={OUTDOOR_LINE_HALO} strokeWidth="5.4" strokeDasharray={dash.map(n=>n*3).join(' ')}/>
  <path d="M0 8H58" stroke={color} strokeWidth="3" strokeDasharray={dash.map(n=>n*3).join(' ')}/></svg>;

// A pale edge keeps the darkest grades readable on a dark panel.
const gradeLine=(color:string)=>pathLine(color,OUTDOOR_VISIBILITY.clear);
const roadLine=(color:string,edge:string,width:number,dash:readonly number[]=[1,0])=><svg width="58" height="16" viewBox="0 0 58 16" aria-hidden="true"><path d="M0 8H58" stroke={edge} strokeWidth={width+roadCasingWidth} strokeDasharray={dash.map(n=>n*(width+roadCasingWidth)).join(' ')}/><path d="M0 8H58" stroke={color} strokeWidth={width}/></svg>;
const approachLine=(preferred=false)=><svg width="58" height="16" viewBox="0 0 58 16" aria-hidden="true"><path d="M0 8H58" stroke={OUTDOOR_LINE_HALO} strokeWidth={preferred?9:8}/><path d="M0 8H58" stroke={preferred?PREFERRED_APPROACH_COLOR:APPROACH_COLOR} strokeWidth={preferred?5:4}/>{preferred?<path d="M0 8H58" stroke={OUTDOOR_LINE_HALO} strokeWidth="1.2"/>:null}</svg>;
const surfaceLabels={
  paved:'Edge: paved',unpaved:'Edge: unpaved',unknown:'Edge: surface not mapped',restricted:'Edge: private or no access',
} satisfies Record<keyof typeof OUTDOOR_WAY_COLORS,string>;
const surfaces=Object.keys(surfaceLabels) as (keyof typeof surfaceLabels)[];
/** One legend entry with its own toggle, the same in every application. */
export function LegendToggleRow({symbol,label,title,help,checked,onChange}:{symbol:ReactNode;label:string;title?:string|undefined;help?:string|undefined;checked:boolean;onChange:(checked:boolean)=>void}){
  const {t}=useExplorerLanguage();
  return <div className="map-tool-toggle legend-toggle-row"><span className="legend-row">{symbol}<span>{label}</span>{help?<LegendHelp label={label}>{help}</LegendHelp>:null}</span>
    <Switch size="small" aria-label={t('Show {layer}',{layer:title??label})} checked={checked} onChange={onChange} /></div>;
}
/** Sector access uses the same symbols in both applications, nested under its owner. */
export function SectorAccessLegend({parking=true,approaches=true,parkingToggle,approachesToggle,viewport}:{viewport?:LegendViewport|undefined;parking?:boolean;approaches?:boolean;parkingToggle?:LegendToggle|undefined;approachesToggle?:LegendToggle|undefined}){
  const {t}=useExplorerLanguage();
  const row=(symbol:ReactNode,label:string,toggle?:LegendToggle)=>toggle?<LegendToggleRow symbol={symbol} label={t(label)} {...toggle}/>:<span className="legend-row">{symbol}<span>{t(label)}</span></span>;
  return <div className="legend-sector-access" role="group" aria-label={t('Sector access')}>
    {parking||parkingToggle?row(<ParkingPinSymbol size={32}/>,'Parking',parkingToggle):null}
    {approaches||approachesToggle?<>
      {row(approachLine(),'Approach path · Rockdev',approachesToggle)}
      {(!viewport||viewport.seen.has('preferred'))&&row(approachLine(true),'Preferred approach')}
      {(!viewport||viewport.seen.has('connector'))&&row(pathLine(APPROACH_COLOR,[4/3,8/3]),'Parking connection · internal route not mapped')}
    </>:null}
  </div>;
}
export function legendSections(content:ExplorerLegendContent,t:ReturnType<typeof useExplorerLanguage>['t'],showObsolete:boolean):LegendGroup[]{
  const view=content.viewport;
  const has=(key:string)=>!view||view.seen.has(key);
  const row=(symbol:ReactNode,label:ReactNode,key?:string)=><span className="legend-row" key={key}>{symbol}<span>{label}</span></span>;
  const grades=OUTDOOR_DIFFICULTIES.filter(item=>has('grade:'+item.tag));
  const graded=view?grades.length>0||has('grade:unrated'):content.osmTrails||content.rockdevTrails||!!content.trailsToggle;
  const legacy=Object.entries(trailPresentation).filter(([key])=>view?has('legacy:'+key):content.osmTrails&&!content.outdoor);
  const trailsToggle=!view||view.available.has('trail')||view.available.has('legacy-trail')?content.trailsToggle:undefined;
  const ferrata=view?has('ferrata'):content.viaFerratas;
  const official=view?has('official'):content.officialRoutes;
  const authored=view?has('authored'):content.rockdevTrails;
  const pathSymbols=graded||legacy.length||ferrata||official||authored;
  const paths=pathSymbols||trailsToggle;
  const classes=[...roadClasses,localRoad].filter(road=>has('road:'+road.id));
  const roads=view?classes.length||content.roadsToggle&&(view.available.has('road')||view.available.has('context-road')):content.roads||content.roadsToggle;
  const textures=OUTDOOR_LANDSCAPES.filter(item=>has('texture:'+item.id));
  const landscape=view?textures.length||has('water')||has('seasonal')||has('contours'):content.outdoor;
  const sections:(LegendGroup|null)[]=[
    content.objects?({key:'places',title:'Places',body:content.objects}):null,
    ...(content.groups??[]),
    // Obsolete records are the map's own vocabulary in both applications; the switch only declutters, never defaults off.
    ({key:'obsolete',title:'Obsolete records',help:OBSOLETE_HELP,toggle:{checked:showObsolete,onChange:setShowObsoleteRecords},body:!['obsolete-place','obsolete-access','obsolete-outline'].some(has)?null:<>
      {has('obsolete-place')&&row(<span className="rockexplorer-obsolete-badge"/>,t('Obsolete place · awaiting an update'))}
      {has('obsolete-access')&&row(obsoleteLine(),t('Obsolete parking or approach · grey, never preferred'))}
      {has('obsolete-outline')&&row(obsoleteOutline(),t('Obsolete area or sector outline'))}
    </>}),
    paths?({key:'paths',title:'Trails & paths',toggle:trailsToggle,body:!pathSymbols?null:<>
      {graded?<>
        {grades.map(item=><span className="legend-row legend-row--explained" key={item.tag}>{gradeLine(item.color)}<span>{t(item.label)}</span><LegendHelp label={t(item.label)}>{t(sacDefinitions[item.grade]!)}</LegendHelp></span>)}
        {has('grade:unrated')&&row(pathLine(OUTDOOR_NEUTRAL),t('Unrated path'))}
        <BodyParagraph type="secondary">{t('SAC grades describe mapped difficulty, not guaranteed access or suitability.')}</BodyParagraph></>:null}
      {authored?row(pathLine(OUTDOOR_NEUTRAL,OUTDOOR_AUTHORED_DASH),t('Rockdev trail · dashed, coloured by difficulty')):null}
      {legacy.map(([key,item])=>row(line(item.color,item.dash.map(n=>n*3).join(' ')),t(item.label),key))}
      {(view||content.outdoor)&&graded?Object.entries(OUTDOOR_VISIBILITY).filter(([name])=>has('visibility:'+name)).map(([name,dash])=>row(pathLine(OUTDOOR_NEUTRAL,dash),t('Trail visibility: {value}',{value:t(name)}),name)):null}
      {ferrata?row(<svg width="58" height="16" viewBox="0 0 58 16" aria-hidden="true"><path d="M0 8H58" stroke={OUTDOOR_LINE_HALO} strokeWidth="7" strokeDasharray="4 4"/><path d="M0 8H58" stroke={OUTDOOR_VIA_FERRATA.color} strokeWidth={OUTDOOR_VIA_FERRATA.width} strokeDasharray={OUTDOOR_VIA_FERRATA.dash.map(n=>n*OUTDOOR_VIA_FERRATA.width).join(" ")}/><path d="M0 8H58" stroke={OUTDOOR_VIA_FERRATA.color} strokeWidth="1"/></svg>,t(OUTDOOR_VIA_FERRATA.label)):null}
      {official?row(<OfficialRouteSwatch/>,<>{t('Official routes · incomplete coverage')}<LegendHelp label={t('Official routes')}>{t('Routes published by the responsible authority. The map may not include all official routes.')}</LegendHelp></>):null}
    </>}):null,
    roads?({key:'roads',title:'Roads',toggle:content.roadsToggle,help:(view?view.available.has('road'):content.outdoor)?ROAD_ENCODING_HELP:undefined,body:!classes.length?null:<>
      {classes.map(road=>row(roadLine(road.color,OSM_ROAD_CASING,road.width),t(road.label),road.label))}
      {(view||content.outdoor)?<>{surfaces.filter(key=>has('surface:'+key)).map(key=>row(roadLine(localRoad.color,OUTDOOR_WAY_COLORS[key],localRoad.width,OUTDOOR_SURFACE_DASH[key]),t(surfaceLabels[key]),key))}
</>:null}
    </>}):null,
    landscape?({key:'landscape',title:'Landscape',body:<>
      {has('water')&&row(line(OUTDOOR_WATER.color,undefined,1.8),t('Watercourse'))}
      {has('seasonal')&&row(line(OUTDOOR_WATER.color,OUTDOOR_WATER.seasonalDash.map(n=>n*1.8).join(' '),1.8),t('Seasonal watercourse'))}
      {textures.map(landscape=>row(<svg width="34" height="26" viewBox="0 0 34 26" aria-hidden="true"><rect width="34" height="26" rx="3" fill={landscape.color}/>
        <path transform="translate(7 3)" d={landscape.path} fill="none" stroke={landscape.ink} strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round"/></svg>,t(landscape.label),landscape.id))}
      {has('contours')&&<BodyParagraph type="secondary">{t('Brown contours show elevations in metres.')}</BodyParagraph>}</>}):null,
    ...(view?.ramps??content.rasters??[]).filter(layer=>layer.legend.length).map(layer=>({key:'raster:'+layer.id,title:layer.title,body:<div className="map-key-ramp">
      {layer.legend.map(stop=>row(<i className="map-key-ramp-swatch" style={{background:stop.color}}/>,`${t(String(stop.value))}${layer.units??''}`,String(stop.value)))}</div>})),
    ...(content.lateGroups??[]),
  ];
  return sections.filter((group):group is LegendGroup=>group!==null);
}
import {APPROACH_COLOR,PREFERRED_APPROACH_COLOR} from './map/access-presentation.js';
import {obsoletePresentation,setShowObsoleteRecords} from './map/obsolete-presentation.js';

const OBSOLETE_HELP='Records the current import has not delivered again yet. They stay on the map, marked, until it does. Only the record itself is marked, never what it contains.';
const obsoleteLine=()=><svg width="58" height="16" viewBox="0 0 58 16" aria-hidden="true"><path d="M0 8H58" stroke={OUTDOOR_LINE_HALO} strokeWidth="8" opacity={.95*obsoletePresentation.lineOpacity}/>
  <path d="M0 8H58" stroke={obsoletePresentation.color} strokeWidth="4" opacity={obsoletePresentation.lineOpacity}/></svg>;
const obsoleteOutline=()=><svg width="34" height="26" viewBox="0 0 34 26" aria-hidden="true"><rect x="2" y="2" width="30" height="22" rx="4" fill={obsoletePresentation.color} fillOpacity=".08"
  stroke={obsoletePresentation.color} strokeWidth="2" strokeOpacity={obsoletePresentation.outlineOpacity}/></svg>;

const ROAD_ENCODING_HELP='Road width and colour show road class. Dark solid, brown dashed, grey dotted and red dotted edges mean paved, unpaved, unknown and restricted access. Trail gaps show visibility; blue lines are watercourses.';
