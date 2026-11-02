import {ExplorerDisclosure} from './ExplorerDisclosure.js';
import {Typography} from 'antd';
import type {ReactNode} from 'react';
import {OSM_ROAD_CASING} from './map/osm-roads.js';
import {OUTDOOR_ROAD_COLORS,OUTDOOR_DIFFICULTIES,OUTDOOR_LANDSCAPES,OUTDOOR_NEUTRAL,OUTDOOR_VIA_FERRATA,OUTDOOR_VISIBILITY,OUTDOOR_OFFICIAL_ROUTE,OUTDOOR_WAY_COLORS} from './map/vocabulary.js';
import {trailPresentation} from './map/presentation-registry.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
export interface ExplorerLegendContent {
  objects?:ReactNode;extensions?:ReactNode;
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
/** The map legend: read-only, and built only from what the map currently shows. */
export function MapLegend({content,open,onOpenChange}:{content:ExplorerLegendContent;open:boolean;onOpenChange:(open:boolean)=>void}){
  const {t}=useExplorerLanguage();
  const section=(title:string,children:ReactNode)=><section className="map-key-section" aria-label={t(title)}><Typography.Text strong>{t(title)}</Typography.Text>{children}</section>;
  const row=(symbol:ReactNode,label:ReactNode,key?:string)=><span className="legend-row" key={key}>{symbol}<span>{label}</span></span>;
  const paths=content.approaches||content.osmTrails||content.rockdevTrails||content.viaFerratas||content.officialRoutes;
  const graded=content.osmTrails||content.rockdevTrails;
  // A closed legend builds nothing, so it costs nothing on each map update.
  const sections=!open?[]:[
    content.objects?section('Places',content.objects):null,
    paths?section('Paths & access',<>
      {content.approaches?<>{row(line(APPROACH_COLOR,undefined,4),t('Approach path · Rockdev'))}{row(line(PREFERRED_APPROACH_COLOR,undefined,5),t('Preferred approach'))}
        {row(<svg width="34" height="12" aria-hidden="true"><path d="M0 6H27" stroke={APPROACH_COLOR} strokeWidth="3" strokeDasharray="2 4"/><circle cx="28" cy="6" r="4" fill="#fff" stroke={APPROACH_COLOR} strokeWidth="2"/></svg>,t('Parking connection · internal route not mapped'))}</>:null}
      {content.rockdevTrails?row(line(OUTDOOR_NEUTRAL,'5 3'),t('Rockdev trail · dashed, coloured by difficulty')):null}
      {content.osmTrails&&!content.outdoor?Object.values(trailPresentation).map(item=>row(line(item.color,item.dash[1]?'4 3':undefined),t(item.label),item.label)):null}
      {content.viaFerratas?row(line(OUTDOOR_VIA_FERRATA.color),t(OUTDOOR_VIA_FERRATA.label)):null}
      {content.officialRoutes?row(<OfficialRouteSwatch/>,t('Official routes · published by the responsible authority; coverage is incomplete')):null}
      {content.outdoor&&content.osmTrails?Object.entries(OUTDOOR_VISIBILITY).map(([name,dash])=>row(line(OUTDOOR_NEUTRAL,dash.join(' '),2),t('Trail visibility: {value}',{value:t(name)}),name)):null}
    </>):null,
    content.roads?section('Roads',<>
      {ROAD_LEGEND.map(road=>row(roadLine(road.color,OSM_ROAD_CASING,road.width),t(road.label),road.label))}
      {content.outdoor?<>{SURFACE_LEGEND.map(surface=>row(roadLine(OUTDOOR_ROAD_COLORS.other,surface.color,2),t(surface.label),surface.label))}
        <Typography.Paragraph type="secondary">{t('Width indicates road or path scale. The outer pattern shows track quality; the centre pattern shows trail visibility. Missing tags remain unknown.')}</Typography.Paragraph></>:null}
    </>):null,
    graded?section('Difficulty (SAC hiking scale)',<>
      {OUTDOOR_DIFFICULTIES.map(item=>row(line(item.color),t(item.label),item.tag))}
      {row(line(OUTDOOR_NEUTRAL),t('Unrated path'))}
      <details className="map-key-definitions"><summary>{t('What each grade means')}</summary>
        <dl>{OUTDOOR_DIFFICULTIES.map(item=><div key={item.tag}><dt>{t(item.label)}</dt><dd>{t(sacDefinitions[item.grade]!)}</dd></div>)}</dl>
        <Typography.Paragraph type="secondary">{t('Grades describe mapped tags; they do not guarantee access or route suitability.')}</Typography.Paragraph>
      </details></>):null,
    content.outdoor?section('Landscape',<>
      {OUTDOOR_LANDSCAPES.map(landscape=>row(<svg width="34" height="26" viewBox="0 0 34 26" aria-hidden="true"><rect width="34" height="26" rx="3" fill={landscape.color}/>
        <path transform="translate(7 3)" d={landscape.path} fill="none" stroke={landscape.ink} strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round"/></svg>,t(landscape.label),landscape.id))}
      <Typography.Paragraph type="secondary">{t('Brown contours show elevations in metres.')}</Typography.Paragraph></>):null,
    ...content.rasters.filter(layer=>layer.legend.length).map(layer=>section(layer.title,<div className="map-key-ramp">
      {layer.legend.map(stop=>row(<i className="map-key-ramp-swatch" style={{background:stop.color}}/>,`${stop.value}${layer.units??''}`,String(stop.value)))}</div>)),
    content.extensions,
  ].filter(Boolean);
  return <ExplorerDisclosure className="rockdev-map-key" title="Legend" label="Map legend" open={open} onOpenChange={onOpenChange}>
    <div className="map-key-content">{!open?null:sections.length?sections:<Typography.Text type="secondary">{t('Nothing on the map needs a key here. Zoom in or turn on layers.')}</Typography.Text>}</div>
  </ExplorerDisclosure>;
}
import {APPROACH_COLOR,PREFERRED_APPROACH_COLOR} from './map/access-presentation.js';
