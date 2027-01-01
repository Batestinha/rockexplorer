import { Accordion, BodyText, Switch } from "@topomare/ui";
import type {VisibilityGroup} from './legend-visibility.js';
import {POI_CATEGORIES} from './map/map-annotations.js';
import type {PoiCategory} from './map/presentation-types.js';
import {LegendHelp} from './LegendHelp.js';
import {ExplorerDisclosure} from './ExplorerDisclosure.js';

import {Fragment,useState,type ReactNode} from 'react';
import {OSM_ROAD_CASING} from './map/osm-roads.js';
import {OUTDOOR_ROAD_COLORS,OUTDOOR_DIFFICULTIES,OUTDOOR_LANDSCAPES,OUTDOOR_NEUTRAL,OUTDOOR_VIA_FERRATA,OUTDOOR_VISIBILITY,OUTDOOR_OFFICIAL_ROUTE,OUTDOOR_WAY_COLORS} from './map/vocabulary.js';
import {markerRegistry,markers,trailPresentation} from './map/presentation-registry.js';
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
  pathControls?:VisibilityGroup<typeof pathLayers[number]>;
  poiControls?:VisibilityGroup<PoiCategory>;
  trailsToggle?:LegendToggle|undefined;roadsToggle?:LegendToggle|undefined;
  approaches:boolean;osmTrails:boolean;rockdevTrails:boolean;roads:boolean;viaFerratas:boolean;officialRoutes:boolean;
  outdoor:boolean;pois:boolean;rasters:readonly {id:string;title:string;units?:string|null|undefined;legend:readonly {value:string|number;color:string}[]}[];
}
export function OfficialRouteSwatch(){return pathLine(OUTDOOR_OFFICIAL_ROUTE.color,OUTDOOR_OFFICIAL_ROUTE.dash);}
const viaSymbol=<svg width="58" height="16" viewBox="0 0 58 16" aria-hidden="true"><path d="M0 8H58" stroke={OUTDOOR_LINE_HALO} strokeWidth="7" strokeDasharray="4 4"/><path d="M0 8H58" stroke={OUTDOOR_VIA_FERRATA.color} strokeWidth="4" strokeDasharray="4 4"/><path d="M0 8H58" stroke={OUTDOOR_VIA_FERRATA.color} strokeWidth="1"/></svg>;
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

// A path source defines both its switch and its entry in the section-wide selection.
const pathRows=[
  {key:'trails',label:'Trails · OpenStreetMap',symbol:pathLine(OUTDOOR_NEUTRAL)},
  {key:'rockdevTrails',label:'Trails · Rockdev',symbol:pathLine(OUTDOOR_NEUTRAL,OUTDOOR_AUTHORED_DASH)},
  {key:'officialRoutes',label:'Official routes',symbol:<OfficialRouteSwatch/>,
    help:'Routes published by the responsible authority. The map may not include all official routes.'},
  {key:'viaFerratas',label:OUTDOOR_VIA_FERRATA.label,symbol:viaSymbol},
] as const;
export const pathLayers=pathRows.map(item=>item.key);

// A pale edge keeps the darkest grades readable on a dark panel.
const gradeLine=(color:string)=>pathLine(color,OUTDOOR_VISIBILITY.clear);
const roadLine=(color:string,edge:string,width:number,dash:readonly number[]=[1,0])=><svg width="58" height="16" viewBox="0 0 58 16" aria-hidden="true"><path d="M0 8H58" stroke={edge} strokeWidth={width+3} strokeDasharray={dash.map(n=>n*2).join(' ')}/><path d="M0 8H58" stroke={color} strokeWidth={width}/></svg>;
const approachLine=(preferred=false)=><svg width="58" height="16" viewBox="0 0 58 16" aria-hidden="true"><path d="M0 8H58" stroke={OUTDOOR_LINE_HALO} strokeWidth={preferred?9:8}/><path d="M0 8H58" stroke={preferred?PREFERRED_APPROACH_COLOR:APPROACH_COLOR} strokeWidth={preferred?5:4}/>{preferred?<path d="M0 8H58" stroke={OUTDOOR_LINE_HALO} strokeWidth="1.2"/>:null}</svg>;
const ROAD_LEGEND=[
  {label:'Motorway',color:OUTDOOR_ROAD_COLORS.motorway,width:7},
  {label:'Main road',color:OUTDOOR_ROAD_COLORS.primary,width:5.5},
  {label:'Secondary road',color:OUTDOOR_ROAD_COLORS.secondary,width:4},
  {label:'Local road or street',color:OUTDOOR_ROAD_COLORS.other,width:2.5},
] as const;
const SURFACE_LEGEND=[
  {label:'Edge: paved',color:OUTDOOR_WAY_COLORS.paved,dash:OUTDOOR_SURFACE_DASH.paved},
  {label:'Edge: unpaved',color:OUTDOOR_WAY_COLORS.unpaved,dash:OUTDOOR_SURFACE_DASH.unpaved},
  {label:'Edge: surface not mapped',color:OUTDOOR_WAY_COLORS.unknown,dash:OUTDOOR_SURFACE_DASH.unknown},
  {label:'Edge: private or no access',color:OUTDOOR_WAY_COLORS.restricted,dash:OUTDOOR_SURFACE_DASH.restricted},
] as const;
/** One legend entry with its own toggle, the same in every application. */
export function LegendToggleRow({symbol,label,title,help,checked,onChange,accessibleLabel}:{accessibleLabel?:string;symbol:ReactNode;label:string;title?:string|undefined;help?:string|undefined;checked:boolean;onChange:(checked:boolean)=>void}){
  const {t}=useExplorerLanguage();
  return <div className="map-tool-toggle legend-toggle-row"><span className="legend-row">{symbol}<span>{label}</span>{help?<LegendHelp label={label}>{help}</LegendHelp>:null}</span>
    <Switch size="small" aria-label={accessibleLabel??t('Show {layer}',{layer:title??label})} checked={checked} onChange={onChange} /></div>;
}
/** Parking and approach symbols share a section in both applications. */
export function SectorAccessLegend({parking=true,approaches=true,parkingToggle,approachesToggle}:{parking?:boolean;approaches?:boolean;parkingToggle?:LegendToggle|undefined;approachesToggle?:LegendToggle|undefined}){
  const {t}=useExplorerLanguage();
  const row=(symbol:ReactNode,label:string,toggle?:LegendToggle)=>toggle?<LegendToggleRow symbol={symbol} label={t(label)} {...toggle}/>:<span className="legend-row">{symbol}<span>{t(label)}</span></span>;
  return <div className="legend-sector-access" role="group" aria-label={t('Sector access')}>
    {(parking||parkingToggle)&&markers.access.map(key=>
      <Fragment key={key}>{row(<ParkingPinSymbol size={32}/>,markerRegistry[key].label,parkingToggle)}</Fragment>)}
    {approaches||approachesToggle?<>
      {row(approachLine(),'Approach path · Rockdev',approachesToggle)}
      {row(<svg width="58" height="20" viewBox="0 0 58 20" aria-hidden="true">
        <path d="M7 10H51" stroke={TRACE_COLOR} strokeWidth="4" strokeDasharray="12 6"/>
        {[8,50].map(x=><circle key={x} cx={x} cy="10" r="6" fill="white" stroke={TRACE_COLOR} strokeWidth="3"/>)}
      </svg>,'Reference only · rings mark missing connections')}
      {row(approachLine(true),'Preferred approach')}
      <span className="legend-row">{pathLine(APPROACH_COLOR,[4/3,8/3])}
        <span>{t('Parking connection')}</span>
        <LegendHelp label={t('Parking connection')}>{t('The route within the parking area is not mapped.')}</LegendHelp>
      </span>
    </>:null}
  </div>;
}
const SECTIONS_KEY='rockexplorer-legend-sections-v1';
function readClosedSections():Record<string,boolean>{
  try{
    // Keep explicit choices made before the compact layout, including opened sections.
    const raw=localStorage.getItem(SECTIONS_KEY)??sessionStorage.getItem(SECTIONS_KEY);
    if(raw){
      const value=JSON.parse(raw);
      if(value&&typeof value==='object'&&!Array.isArray(value))
        return Object.fromEntries(Object.entries(value).filter((entry):entry is [string,boolean]=>typeof entry[1]==='boolean'));
    }
  }catch{/* Storage is optional. */}
  return {};
}
/** The map legend. Every section collapses; toggles change the same settings as Layers and Filters. */
export function MapLegend({content,open,onOpenChange}:{content:ExplorerLegendContent;open:boolean;onOpenChange:(open:boolean)=>void}){
  const {t}=useExplorerLanguage(),showObsolete=useShowObsoleteRecords();
  const [closed,setClosed]=useState(readClosedSections);
  const section=({key,title,body,toggle,help}:LegendGroup)=><Accordion flat size="small" className="map-key-section"
    key={key} data-legend-section={key} aria-label={t(title)} value={(closed[key]??(key!=='places'))?[]:[key]}
    onValueChange={keys=>{
      const next={...closed,[key]:!keys.includes(key)};
      setClosed(next);
      try{localStorage.setItem(SECTIONS_KEY,JSON.stringify(next));}catch{/* Storage is optional. */}
    }} sections={[{key,label:t(title),extra:<span className="map-key-switch">
      {help?<LegendHelp label={t(title)}>{t(help)}</LegendHelp>:null}
      {toggle?<Switch size="small" aria-label={t('Show {layer}',{layer:t(title)})} checked={toggle.checked} onChange={toggle.onChange}/>:null}
    </span>,children:<div className="map-key-body" data-off={toggle&&!toggle.checked?'true':undefined}>{body}</div>}]} />;
  const row=(symbol:ReactNode,label:ReactNode,key?:string)=><span className="legend-row" key={key}>{symbol}<span>{label}</span></span>;
  const pathsControl=content.pathControls;
  const trailsOn=!!pathsControl||!!content.trailsToggle;
  const graded=content.osmTrails||content.rockdevTrails||trailsOn;
  const paths=graded||content.viaFerratas||content.officialRoutes;
  const roads=content.roads||!!content.roadsToggle;
  // A closed legend builds nothing, so it costs nothing on each map update.
  const sections=!open?[]:[
    content.objects?section({key:'places',title:'Places',body:content.objects}):null,
    ...(content.groups??[]).map(section),
    paths?section({key:'paths',title:'Trails & paths',toggle:pathsControl?.toggle??content.trailsToggle,help:graded?'SAC grades describe mapped difficulty, not guaranteed access or suitability.':undefined,body:<>
      {pathsControl?pathRows.map(item=><LegendToggleRow key={item.key}
        symbol={<span className="legend-path-swatch">{item.symbol}</span>} label={t(item.label)}
        help={'help' in item?t(item.help):undefined} {...pathsControl.row(item.key)}/>):<>
      {content.rockdevTrails?row(pathLine(OUTDOOR_NEUTRAL,OUTDOOR_AUTHORED_DASH),t('Rockdev trail · dashed, coloured by difficulty')):null}
      {content.viaFerratas?row(viaSymbol,t(OUTDOOR_VIA_FERRATA.label)):null}
      {content.officialRoutes?row(<OfficialRouteSwatch/>,<>{t('Official routes · incomplete coverage')}<LegendHelp label={t('Official routes')}>{t('Routes published by the responsible authority. The map may not include all official routes.')}</LegendHelp></>):null}
      </>}
      {graded?<>
        {OUTDOOR_DIFFICULTIES.map(item=><span className="legend-row legend-row--explained" key={item.tag}>{gradeLine(item.color)}<span>{t(item.label)}</span><LegendHelp label={t(item.label)}>{t(sacDefinitions[item.grade]!)}</LegendHelp></span>)}
        {row(pathLine(OUTDOOR_NEUTRAL),t('Unrated path'))}
      </>:null}
      {(pathsControl||content.osmTrails)&&!content.outdoor?Object.values(trailPresentation).map(item=>row(line(item.color,item.dash[1]?'4 3':undefined),t(item.label),item.label)):null}
      {content.outdoor&&graded?Object.entries(OUTDOOR_VISIBILITY).map(([name,dash])=>row(pathLine(OUTDOOR_NEUTRAL,dash),t('Trail visibility: {value}',{value:t(name)}),name)):null}
    </>}):null,
    roads?section({key:'roads',title:'Roads',toggle:content.roadsToggle,help:content.outdoor?ROAD_ENCODING_HELP:undefined,body:<>
      {ROAD_LEGEND.map(road=>row(roadLine(road.color,OSM_ROAD_CASING,road.width),t(road.label),road.label))}
      {content.outdoor?<>{SURFACE_LEGEND.map(surface=>row(roadLine(OUTDOOR_ROAD_COLORS.other,surface.color,2.5,surface.dash),t(surface.label),surface.label))}
</>:null}
    </>}):null,
    content.poiControls?section({key:'pois',title:'Points of interest',toggle:content.poiControls.toggle,body:
      POI_CATEGORIES.map(category=><LegendToggleRow key={category.value} symbol={null}
        label={t(category.label)} {...content.poiControls!.row(category.value)}/>)
    }):null,
    content.outdoor?section({key:'landscape',title:'Landscape',help:'Brown contours show elevations in metres.',body:<>
      {row(line(OUTDOOR_WATER.color,undefined,1.8),t('Watercourse'))}
      {row(line(OUTDOOR_WATER.color,OUTDOOR_WATER.seasonalDash.map(n=>n*1.8).join(' '),1.8),t('Seasonal watercourse'))}
      {OUTDOOR_LANDSCAPES.map(landscape=>row(<svg width="34" height="26" viewBox="0 0 34 26" aria-hidden="true"><rect width="34" height="26" rx="3" fill={landscape.color}/>
        <path transform="translate(7 3)" d={landscape.path} fill="none" stroke={landscape.ink} strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round"/></svg>,t(landscape.label),landscape.id))}
    </>}):null,
    // Obsolete records are the map's own vocabulary in both applications; the switch only declutters, never defaults off.
    section({key:'obsolete',title:'Obsolete records',help:OBSOLETE_HELP,toggle:{checked:showObsolete,onChange:setShowObsoleteRecords},body:<>
      {row(<span className="rockexplorer-obsolete-badge"/>,t('Obsolete place · awaiting an update'))}
      {row(obsoleteLine(),t('Obsolete parking or approach · grey, never preferred'))}
      {row(obsoleteOutline(),t('Obsolete area or sector outline'))}
    </>}),
    ...content.rasters.filter(layer=>layer.legend.length).map(layer=>section({key:'raster:'+layer.id,title:layer.title,body:<div className="map-key-ramp">
      {layer.legend.map(stop=>row(<i className="map-key-ramp-swatch" style={{background:stop.color}}/>,`${stop.value}${layer.units??''}`,String(stop.value)))}</div>})),
    ...(content.lateGroups??[]).map(section),
  ].filter(Boolean);
  return <ExplorerDisclosure className="rockdev-map-key" title="Legend" label="Map legend" open={open} onOpenChange={onOpenChange}>
    <div className="map-key-content">{!open?null:sections.length?sections:<BodyText type="secondary">{t('Nothing on the map needs a key here. Zoom in or turn on layers.')}</BodyText>}</div>
  </ExplorerDisclosure>;
}
import {TRACE_COLOR} from './map/walk-display.js';
import {APPROACH_COLOR,PREFERRED_APPROACH_COLOR} from './map/access-presentation.js';
import {obsoletePresentation,setShowObsoleteRecords,useShowObsoleteRecords} from './map/obsolete-presentation.js';

const OBSOLETE_HELP='Records the current import has not delivered again yet. They stay on the map, marked, until it does. Only the record itself is marked, never what it contains.';
const obsoleteLine=()=><svg width="58" height="16" viewBox="0 0 58 16" aria-hidden="true"><path d="M0 8H58" stroke={OUTDOOR_LINE_HALO} strokeWidth="8" opacity={.95*obsoletePresentation.lineOpacity}/>
  <path d="M0 8H58" stroke={obsoletePresentation.color} strokeWidth="4" opacity={obsoletePresentation.lineOpacity}/></svg>;
const obsoleteOutline=()=><svg width="34" height="26" viewBox="0 0 34 26" aria-hidden="true"><rect x="2" y="2" width="30" height="22" rx="4" fill={obsoletePresentation.color} fillOpacity=".08"
  stroke={obsoletePresentation.color} strokeWidth="2" strokeOpacity={obsoletePresentation.outlineOpacity}/></svg>;

const ROAD_ENCODING_HELP='Road width and colour show road class. Dark solid, brown dashed, grey dotted and red dotted edges mean paved, unpaved, unknown and restricted access. Trail gaps show visibility; blue lines are watercourses.';
