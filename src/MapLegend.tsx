import {LegendHelp} from './LegendHelp.js';
import {ExplorerDisclosure} from './ExplorerDisclosure.js';
import {Switch,Typography} from 'antd';
import {useState,type ReactNode} from 'react';
import {OSM_ROAD_CASING} from './map/osm-roads.js';
import {OUTDOOR_ROAD_COLORS,OUTDOOR_DIFFICULTIES,OUTDOOR_LANDSCAPES,OUTDOOR_NEUTRAL,OUTDOOR_VIA_FERRATA,OUTDOOR_VISIBILITY,OUTDOOR_OFFICIAL_ROUTE,OUTDOOR_WAY_COLORS} from './map/vocabulary.js';
import {trailPresentation} from './map/presentation-registry.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {ParkingPinSymbol} from './PlaceSymbol.js';
export interface LegendToggle {checked:boolean;onChange:(checked:boolean)=>void}
export interface LegendGroup {key:string;title:string;body:ReactNode;help?:string|undefined;toggle?:LegendToggle|undefined}
export interface ExplorerLegendContent {
  objects?:ReactNode;
  /** Sections an application adds before the paths, and after the map's own sections. */
  groups?:readonly LegendGroup[];lateGroups?:readonly LegendGroup[];
  /** With a toggle, a section stays in the legend while off, so it can be turned back on. */
  trailsToggle?:LegendToggle|undefined;roadsToggle?:LegendToggle|undefined;
  approaches:boolean;osmTrails:boolean;rockdevTrails:boolean;roads:boolean;viaFerratas:boolean;officialRoutes:boolean;
  outdoor:boolean;pois:boolean;rasters:readonly {id:string;title:string;units?:string|null|undefined;legend:readonly {value:string|number;color:string}[]}[];
}
export function OfficialRouteSwatch(){return <svg width="34" height="12" viewBox="0 0 34 12" aria-hidden="true"><path d="M0 6H34" stroke={OUTDOOR_WAY_COLORS.unknown} strokeWidth="3.4"/><path d="M0 6H34" stroke={OUTDOOR_OFFICIAL_ROUTE.color} strokeWidth="2" strokeDasharray={OUTDOOR_VISIBILITY.unknown.map(n=>n*2).join(' ')}/></svg>;}
// SAC hiking scale, abridged from the Swiss Alpine Club definitions.
const sacDefinitions:Record<number,string>={
  1:'Well-trodden path, flat or gently sloped; little risk of falling.',
  2:'Continuous path, steep in places; some risk of falling. Sure-footedness helps.',
  3:'Exposed passages may need hands for balance; sure-footedness required.',
  4:'Path not always visible; hands needed in places; some exposure.',
  5:'Often pathless; easy climbing passages and real exposure.',
  6:'Mostly pathless; climbing up to grade II and very exposed.',
};
const line=(color:string,dash?:string,width=3)=><svg width="34" height="12" viewBox="0 0 34 12" aria-hidden="true"><path d="M0 6H34" stroke={color} strokeWidth={width} {...(dash?{strokeDasharray:dash}:{})}/></svg>;

// A pale edge keeps the darkest grades readable on a dark panel.
const gradeLine=(color:string)=><svg width="34" height="12" viewBox="0 0 34 12" aria-hidden="true"><path d="M0 6H34" stroke="#fff" strokeOpacity=".7" strokeWidth="5"/><path d="M0 6H34" stroke={color} strokeWidth="3"/></svg>;
const roadLine=(color:string,edge:string,width:number)=><svg width="34" height="12" viewBox="0 0 34 12" aria-hidden="true"><path d="M0 6H34" stroke={edge} strokeWidth={width+2}/><path d="M0 6H34" stroke={color} strokeWidth={width}/></svg>;
const ROAD_LEGEND=[
  {label:'Motorway',color:OUTDOOR_ROAD_COLORS.motorway,width:4},
  {label:'Main road',color:OUTDOOR_ROAD_COLORS.primary,width:3.5},
  {label:'Secondary road',color:OUTDOOR_ROAD_COLORS.secondary,width:3},
  {label:'Local road or street',color:OUTDOOR_ROAD_COLORS.other,width:2},
] as const;
const SURFACE_LEGEND=[
  {label:'Edge: paved',color:OUTDOOR_WAY_COLORS.paved},
  {label:'Edge: unpaved',color:OUTDOOR_WAY_COLORS.unpaved},
  {label:'Edge: surface not mapped',color:OUTDOOR_WAY_COLORS.unknown},
  {label:'Edge: private or no access',color:OUTDOOR_WAY_COLORS.restricted},
] as const;
/** One legend entry with its own toggle, the same in every application. */
export function LegendToggleRow({symbol,label,title,help,checked,onChange}:{symbol:ReactNode;label:string;title?:string|undefined;help?:string|undefined;checked:boolean;onChange:(checked:boolean)=>void}){
  const {t}=useExplorerLanguage();
  return <div className="map-tool-toggle legend-toggle-row"><span className="legend-row">{symbol}<span>{label}</span>{help?<LegendHelp label={label}>{help}</LegendHelp>:null}</span>
    <Switch size="small" aria-label={t('Show {layer}',{layer:title??label})} checked={checked} onChange={onChange}/></div>;
}
/** Sector access uses the same symbols in both applications, nested under its owner. */
export function SectorAccessLegend({parking=true,approaches=true,parkingToggle,approachesToggle}:{parking?:boolean;approaches?:boolean;parkingToggle?:LegendToggle|undefined;approachesToggle?:LegendToggle|undefined}){
  const {t}=useExplorerLanguage();
  const row=(symbol:ReactNode,label:string,toggle?:LegendToggle)=>toggle?<LegendToggleRow symbol={symbol} label={t(label)} {...toggle}/>:<span className="legend-row">{symbol}<span>{t(label)}</span></span>;
  return <div className="legend-sector-access" role="group" aria-label={t('Sector access')}>
    {parking||parkingToggle?row(<ParkingPinSymbol size={32}/>,'Parking',parkingToggle):null}
    {approaches||approachesToggle?<>
      {row(line(APPROACH_COLOR,undefined,4),'Approach path · Rockdev',approachesToggle)}
      {row(line(PREFERRED_APPROACH_COLOR,undefined,5),'Preferred approach')}
      {row(<svg width="34" height="12" aria-hidden="true"><path d="M0 6H27" stroke={APPROACH_COLOR} strokeWidth="3" strokeDasharray="2 4"/><circle cx="28" cy="6" r="4" fill="#fff" stroke={APPROACH_COLOR} strokeWidth="2"/></svg>,'Parking connection · internal route not mapped')}
    </>:null}
  </div>;
}
const SECTIONS_KEY='rockexplorer-legend-sections-v1';
/** The map legend. Every section collapses; toggles change the same settings as Layers and Filters. */
export function MapLegend({content,open,onOpenChange}:{content:ExplorerLegendContent;open:boolean;onOpenChange:(open:boolean)=>void}){
  const {t}=useExplorerLanguage();
  const [closed,setClosed]=useState<Record<string,boolean>>(()=>{try{return JSON.parse(sessionStorage.getItem(SECTIONS_KEY)??'null')??{};}catch{return {};}});
  const section=({key,title,body,toggle,help}:LegendGroup)=><details className="map-key-section" key={key} data-legend-section={key} aria-label={t(title)} open={closed[key]!==true}
    onToggle={event=>{const isClosed=!event.currentTarget.open;if((closed[key]===true)===isClosed)return;const next={...closed,[key]:isClosed};setClosed(next);try{sessionStorage.setItem(SECTIONS_KEY,JSON.stringify(next));}catch{}}}>
    <summary><Typography.Text strong>{t(title)}</Typography.Text>{help?<LegendHelp label={t(title)}>{t(help)}</LegendHelp>:null}
      {toggle?<span className="map-key-switch" onClick={event=>{event.preventDefault();event.stopPropagation();}}><Switch size="small" aria-label={t('Show {layer}',{layer:t(title)})} checked={toggle.checked} onChange={toggle.onChange}/></span>:null}</summary>
    <div className="map-key-body" data-off={toggle&&!toggle.checked?'true':undefined}>{body}</div></details>;
  const row=(symbol:ReactNode,label:ReactNode,key?:string)=><span className="legend-row" key={key}>{symbol}<span>{label}</span></span>;
  const trailsOn=!!content.trailsToggle;
  const graded=content.osmTrails||content.rockdevTrails||trailsOn;
  const paths=graded||content.viaFerratas||content.officialRoutes;
  const roads=content.roads||!!content.roadsToggle;
  // A closed legend builds nothing, so it costs nothing on each map update.
  const sections=!open?[]:[
    content.objects?section({key:'places',title:'Places',body:content.objects}):null,
    ...(content.groups??[]).map(section),
    paths?section({key:'paths',title:'Trails & paths',toggle:content.trailsToggle,body:<>
      {graded?<>
        {OUTDOOR_DIFFICULTIES.map(item=><span className="legend-row legend-row--explained" key={item.tag}>{gradeLine(item.color)}<span>{t(item.label)}</span><LegendHelp label={t(item.label)}>{t(sacDefinitions[item.grade]!)}</LegendHelp></span>)}
        {row(line(OUTDOOR_NEUTRAL),t('Unrated path'))}
        <Typography.Paragraph type="secondary">{t('SAC grades describe mapped difficulty, not guaranteed access or suitability.')}</Typography.Paragraph></>:null}
      {content.rockdevTrails?row(line(OUTDOOR_NEUTRAL,'5 3'),t('Rockdev trail · dashed, coloured by difficulty')):null}
      {content.osmTrails&&!content.outdoor?Object.values(trailPresentation).map(item=>row(line(item.color,item.dash[1]?'4 3':undefined),t(item.label),item.label)):null}
      {content.outdoor&&graded?Object.entries(OUTDOOR_VISIBILITY).map(([name,dash])=>row(line(OUTDOOR_NEUTRAL,dash.join(' '),2),t('Trail visibility: {value}',{value:t(name)}),name)):null}
      {content.viaFerratas?row(line(OUTDOOR_VIA_FERRATA.color),t(OUTDOOR_VIA_FERRATA.label)):null}
      {content.officialRoutes?row(<OfficialRouteSwatch/>,<>{t('Official routes · incomplete coverage')}<LegendHelp label={t('Official routes')}>{t('Routes published by the responsible authority. The map may not include all official routes.')}</LegendHelp></>):null}
    </>}):null,
    roads?section({key:'roads',title:'Roads',toggle:content.roadsToggle,help:content.outdoor?ROAD_ENCODING_HELP:undefined,body:<>
      {ROAD_LEGEND.map(road=>row(roadLine(road.color,OSM_ROAD_CASING,road.width),t(road.label),road.label))}
      {content.outdoor?<>{SURFACE_LEGEND.map(surface=>row(roadLine(OUTDOOR_ROAD_COLORS.other,surface.color,2),t(surface.label),surface.label))}
</>:null}
    </>}):null,
    content.outdoor?section({key:'landscape',title:'Landscape',body:<>
      {OUTDOOR_LANDSCAPES.map(landscape=>row(<svg width="34" height="26" viewBox="0 0 34 26" aria-hidden="true"><rect width="34" height="26" rx="3" fill={landscape.color}/>
        <path transform="translate(7 3)" d={landscape.path} fill="none" stroke={landscape.ink} strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round"/></svg>,t(landscape.label),landscape.id))}
      <Typography.Paragraph type="secondary">{t('Brown contours show elevations in metres.')}</Typography.Paragraph></>}):null,
    ...content.rasters.filter(layer=>layer.legend.length).map(layer=>section({key:'raster:'+layer.id,title:layer.title,body:<div className="map-key-ramp">
      {layer.legend.map(stop=>row(<i className="map-key-ramp-swatch" style={{background:stop.color}}/>,`${stop.value}${layer.units??''}`,String(stop.value)))}</div>})),
    ...(content.lateGroups??[]).map(section),
  ].filter(Boolean);
  return <ExplorerDisclosure className="rockdev-map-key" title="Legend" label="Map legend" open={open} onOpenChange={onOpenChange}>
    <div className="map-key-content">{!open?null:sections.length?sections:<Typography.Text type="secondary">{t('Nothing on the map needs a key here. Zoom in or turn on layers.')}</Typography.Text>}</div>
  </ExplorerDisclosure>;
}
import {APPROACH_COLOR,PREFERRED_APPROACH_COLOR} from './map/access-presentation.js';

const ROAD_ENCODING_HELP='Width indicates road or path scale. The outer pattern shows track quality; the centre pattern shows trail visibility. Missing tags remain unknown.';
