import {GeographicSymbol,geographicSummary} from './GeographicSymbol.js';
import {visibilityGroup,type VisibilityGroup} from './legend-visibility.js';
import {PlaceArtworkSymbol} from './PlaceArtworkSymbol.js';
import {LegendHelp} from './LegendHelp.js';
import type {ReactNode} from 'react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {LegendToggleRow,SectorAccessLegend,type ExplorerLegendContent,type LegendGroup,type LegendToggle} from './MapLegend.js';
import {PlaceSymbol,SketchRingSymbol,VeryRoughSymbol} from './PlaceSymbol.js';
import {VERY_ROUGH_METRES} from './climbing/very-rough.js';
import {DISCIPLINES,DISCIPLINE_COLORS,DISCIPLINE_LABELS} from './map/discipline-mix.js';
import {geographicMarkers,lifecyclePresentation,markers,markerRegistry} from './map/presentation-registry.js';
import type {PlaceLifecycle} from './map/vocabulary.js';
import {DisciplineIcon} from './DisciplineIcon.js';

/**
 * The legend content both applications build. Each application supplies the state it has (which
 * kinds are shown, which switches it offers, its boundary colours) and appends its own groups; the
 * rows, symbols, wording and order of everything both apps show come from here.
 */
export type LegendPlaceKind=typeof markers.places[number];
export const LEGEND_PLACE_KINDS:readonly LegendPlaceKind[]=markers.places;
export type LegendContainerKind=Exclude<LegendPlaceKind,'BOULDER'|'CLIMBING_FACILITY'>;
export const LEGEND_PLACES_DESCRIPTION='Climbing gyms, natural climbing and the sectors, areas and regions that organise it.';
export const LEGEND_LIFECYCLE_DESCRIPTION='Counts appear at the upper right, development stages at the lower left and record status at the upper left. Colored rings show the discipline mix.';
/** What the rings around groups, regions, areas and sectors mean (user, 2026-11-12). */
export const DISCIPLINE_RING_DESCRIPTION='Each color shows a climbing discipline. Larger segments mean a greater share of the climbing at this place or in this group.';
export const SKETCH_RING_LABEL="Estimated position";
export const SKETCH_OUTLINE_LABEL='Estimated boundary';
/** The legend row for a very rough sketch point; `{metres}` is VERY_ROUGH_METRES. */
export const VERY_ROUGH_LABEL='Very rough · >{metres} m uncertainty';
/** What a place panel says about a very rough sketch point (details.veryRough); `{metres}` is VERY_ROUGH_METRES. */
export const VERY_ROUGH_NOTICE='Horizontal uncertainty exceeds {metres} m. The marker retains its estimated coordinates.';
/** The translated very-rough text with the shared threshold in it. */
export const veryRoughText=(text:typeof VERY_ROUGH_LABEL|typeof VERY_ROUGH_NOTICE,t:(key:string)=>string)=>t(text).replace('{metres}',String(VERY_ROUGH_METRES));
export {WHEREABOUTS_LABEL} from './map/place-artwork.js';

export interface PlacesLegendOptions {
  /** Group title and introduction; the shared wording unless an application has a reason to differ. */
  title?:string|undefined;description?:string|undefined;
  /** Kinds shown as rows, in this order. */
  kinds?:readonly LegendPlaceKind[]|undefined;
  /** The group's own switch, and one per kind, when the application lets people hide them. */
  toggle?:LegendToggle|undefined;kindToggle?:((kind:LegendPlaceKind)=>LegendToggle|undefined)|undefined;
  /** Boundary colours of containers whose footprints the map draws. */
  containerColors?:Partial<Record<LegendContainerKind,string>>|undefined;
  /** Sector access rows: shown (true), hidden (false) or shown with a switch. */
  accessToggle?:LegendToggle;
  parking?:boolean|LegendToggle|undefined;approaches?:boolean|LegendToggle|undefined;
  /** The sketch tier: grey ring and dashed outline rows. On unless the map never shows sketch placements. */
  sketch?:boolean|undefined;
  /** Application notes appended after the rows, such as how container markers behave. */
  footer?:ReactNode;
}
export interface LifecycleLegendOptions {
  description?:string|undefined;
  /** Stages in display order; the shared lifecycle table unless the application shows more. */
  stages?:readonly {key:string;label:string;color:string;glyph:ReactNode}[]|undefined;
  toggle?:LegendToggle|undefined;stageToggle?:((key:string)=>LegendToggle|undefined)|undefined;
}
export interface ExplorerLegendInput extends Omit<ExplorerLegendContent,'groups'|'objects'> {
  /** The places group; false when the map shows no places. */
  places?:PlacesLegendOptions|false|undefined;
  /** Development badges in the marker key. Set false to omit these badges. */
  lifecycle?:LifecycleLegendOptions|false|undefined;
  /** Application groups appear before parking and approaches. */
  groups?:readonly LegendGroup[]|undefined;
}

const toggleOf=(value:boolean|LegendToggle|undefined):LegendToggle|undefined=>typeof value==='object'?value:undefined;

function PlacesLegendBody(options:PlacesLegendOptions) {
  const {t,locale}=useExplorerLanguage();
  const kinds=options.kinds??LEGEND_PLACE_KINDS,colors=options.containerColors??{};
  const example=geographicSummary({outdoor:{BOULDERING:12,SPORT:6,TRAD:0,UNKNOWN:0},places:1,matches:18,gyms:0,leads:0,searches:0},false,locale);
  const row=(symbol:ReactNode,label:string,toggle?:LegendToggle)=>toggle?<LegendToggleRow symbol={symbol} label={label} {...toggle}/>:<span className="legend-row">{symbol}<span>{label}</span></span>;
  return <>
    {geographicMarkers.map(m=><div key={m.level} data-legend-geography={m.level}>{row(<GeographicSymbol level={m.level} name={m.example} summary={example} flag="🇵🇹"/>,t(m.label))}</div>)}
    {kinds.map(kind=>{
      const color=kind==='BOULDER'||kind==='CLIMBING_FACILITY'?undefined:colors[kind];
      return <div key={kind} data-legend-kind={kind}>
        {row(<><PlaceSymbol kind={kind} badge={false}/>{color?(kind==='REGION'||kind==='AREA'||kind==='SECTOR'
          // The border of a group is a soft tint over what its members cover, never a line.
          ?<i className="legend-container-boundary" aria-hidden="true" data-container-boundary={kind} data-wash="true" style={{color}}/>
          :<i className="legend-container-boundary" aria-hidden="true" data-container-boundary={kind} style={{borderColor:color}}/>):null}</>,t(markerRegistry[kind].label),options.kindToggle?.(kind))}
      </div>;
    })}
  </>;
}

function MarkerDetails({places,lifecycle}:{places:PlacesLegendOptions;lifecycle:LifecycleLegendOptions|false}){
  const {t}=useExplorerLanguage();
  const kinds=places.kinds??LEGEND_PLACE_KINDS;
  const sketch=places.sketch!==false;
  const hint=(symbol:ReactNode,label:string,help:string)=><span className="legend-row">
    {symbol}<span>{label}</span><LegendHelp label={label}>{help}</LegendHelp>
  </span>;
  return <>
    {lifecycle!==false&&<>
      <span className="legend-subheading">{t('Development stages')}</span>
      <LifecycleLegendBody {...lifecycle}/>
    </>}
    <DisciplineRingLegend/>
    {sketch&&kinds.length>0&&<>
      <span className="legend-subheading">{t('Location certainty')}</span>
      {hint(<SketchRingSymbol/>,t(SKETCH_RING_LABEL),t(SKETCH_POSITION_HELP))}
      {hint(<VeryRoughSymbol/>,veryRoughText(VERY_ROUGH_LABEL,t),veryRoughText(VERY_ROUGH_NOTICE,t))}
    </>}
    {places.footer}
  </>;
}

function accessGroups({accessToggle,kinds=LEGEND_PLACE_KINDS,parking=true,approaches=true}:PlacesLegendOptions):LegendGroup[]{
  if(!kinds.includes('SECTOR')||(parking===false&&approaches===false))return [];
  return [{key:'access',title:'Parking & approaches',toggle:accessToggle,body:<SectorAccessLegend
    parking={parking!==false} parkingToggle={toggleOf(parking)}
    approaches={approaches!==false} approachesToggle={toggleOf(approaches)}/>}];
}

/** The discipline ring colours, as the group and container markers draw them. */
export function DisciplineRingLegend(){
  const {t}=useExplorerLanguage();
  return <div className="legend-discipline-rings" data-legend-rings="true">
    <span className="legend-label-help">{t('Climbing mix')}<LegendHelp label={t('Climbing mix')}>{t(DISCIPLINE_RING_DESCRIPTION)}</LegendHelp></span>
    {DISCIPLINES.map(discipline=><span className="legend-row" key={discipline} data-discipline={discipline}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22"><circle cx="11" cy="11" r="8" fill="#ffffff" stroke={DISCIPLINE_COLORS[discipline]} strokeWidth="4"/></svg>
      <DisciplineIcon discipline={discipline} size={22}/>
      <span>{t(DISCIPLINE_LABELS[discipline])}</span></span>)}
  </div>;
}
/** Only the registered place symbols and their boundaries belong in the initial view. */
export function placesLegendGroup(options:PlacesLegendOptions={}):LegendGroup {
  return {key:'places',title:options.title??'Places',help:options.description??LEGEND_PLACES_DESCRIPTION,toggle:options.toggle,body:<PlacesLegendBody {...options}/>};
}

export const lifecycleLegendStages=(Object.entries(lifecyclePresentation).filter(([key])=>key!=='ARCHIVED') as [PlaceLifecycle,typeof lifecyclePresentation[PlaceLifecycle]][]).map(([key,item])=>({key,...item}));
function LifecycleLegendBody(options:LifecycleLegendOptions) {
  const {t}=useExplorerLanguage();
  return <>
    {(options.stages??lifecycleLegendStages).map(stage=>{
      const symbol=<span className="legend-symbol" style={{background:stage.color}}>{stage.glyph}</span>,toggle=options.stageToggle?.(stage.key);
      return toggle?<LegendToggleRow key={stage.key} symbol={symbol} label={t(stage.label)} {...toggle}/>:<span className="legend-row" key={stage.key}>{symbol}<span>{t(stage.label)}</span></span>;})}
  </>;
}
/** The lifecycle badges, explained once in the same words in every application. */
export function lifecycleLegendGroup(options:LifecycleLegendOptions={}):LegendGroup {
  return {key:'lifecycle',title:'Development stages',help:options.description??LEGEND_LIFECYCLE_DESCRIPTION,toggle:options.toggle,body:<LifecycleLegendBody {...options}/>};
}

// Keep the lifecycle key so existing section preferences continue to apply.
export function explorerLegendContent({places={},lifecycle={},groups=[],...rest}:ExplorerLegendInput):ExplorerLegendContent {
  const sections:LegendGroup[]=[];
  if(places!==false){
    sections.push(placesLegendGroup(places),{
      key:'lifecycle',title:'Marker badges & rings',
      help:lifecycle===false?undefined:lifecycle.description??LEGEND_LIFECYCLE_DESCRIPTION,
      toggle:lifecycle===false?undefined:lifecycle.toggle,
      body:<MarkerDetails places={places} lifecycle={lifecycle}/>,
    });
  }else if(lifecycle!==false)sections.push(lifecycleLegendGroup(lifecycle));
  sections.push(...groups);
  if(places!==false)sections.push(...accessGroups(places));
  return {...rest,groups:sections};
}

export const SKETCH_POSITION_HELP='The position is inferred from available evidence and may be off the mark.';
export const SKETCH_OUTLINE_HELP='This outline follows a guide sketch. Its real position has not been verified.';
export const CONTAINER_LEGEND_HELP='R stands for region, A for area and S for sector. Zoom in to see the places inside. The stage reflects their development.';
export const SEARCH_AREA_LEGEND_HELP='Creating or importing a matching boulder or cliff inside its search area consumes the area successfully. It leaves the map; the place keeps its provenance.';
export const OPPORTUNITY_LEGEND_HELP='An amber question mark identifies a lead. The silhouette shows what to look for. A boulder or cliff lead can become a confirmed place. Adding boulders inside an area lead closes it and preserves their source.';
export const BUSTED_LEGEND_HELP='Marked unsuccessful. Hidden unless this switch is on.';
export const DIRECT_OPPORTUNITY_HELP='Direct candidate: convert it into a matching boulder or cliff. The opportunity leaves the map; the place keeps its provenance.';
export const AREA_OPPORTUNITY_HELP='Area opportunity: creating or importing boulders inside consumes it successfully. The area leaves the map; the boulders keep its provenance.';
export function ContainerLegendHelp(){
  const {t}=useExplorerLanguage();
  return <span className="legend-label-help">{t('Container marker behavior')}<LegendHelp label={t('Container marker behavior')}>{t(CONTAINER_LEGEND_HELP)}</LegendHelp></span>;
}

type LeadControl=NonNullable<typeof markerRegistry[typeof markers.leads[number]]['visibility']>;
type LeadSwitch=LeadControl|'bustedLeads';
type SearchSwitch='searchAreas'|'searched'|'bustedSearchAreas';
type DiscoverySettings=Record<LeadSwitch|SearchSwitch,boolean>;
const leadLabels:Record<LeadControl,string>={
  boulderLeads:'Boulder leads',cliffLeads:'Cliff leads',searchTerrain:'Search terrain',
};

function DiscoveryRows({keys}:{keys:readonly (typeof markers.leads[number]|typeof markers.search[number])[]}){
  const {t}=useExplorerLanguage();
  return <>{keys.map(key=><span className="legend-row" key={key}>
    <PlaceArtworkSymbol artwork={key} size={32}/>
    <span>{t(markerRegistry[key].label)}</span>
  </span>)}</>;
}

function LeadRows({controls}:{controls:VisibilityGroup<LeadSwitch>}){
  const {t}=useExplorerLanguage();
  // Related terrain markers share a switch. Keep all the individual swatches below it.
  const seen=new Set<LeadControl>();
  return <>{markers.leads.map(key=>{
    const control=markerRegistry[key].visibility;
    if(!control||seen.has(control))return null;
    seen.add(control);
    const label=t(leadLabels[control]);
    return <LegendToggleRow key={control} label={label} accessibleLabel={label}
      symbol={control==='searchTerrain'?null:<PlaceArtworkSymbol artwork={key} size={32}/>} {...controls.row(control)}/>;
  })}
    <LegendToggleRow label={t('Busted leads')} accessibleLabel={t('Show busted leads')}
      symbol={<PlaceArtworkSymbol artwork="LEAD" busted size={32}/>} {...controls.row('bustedLeads')}/>
    <DiscoveryRows keys={markers.leads.filter(key=>!markerRegistry[key].visibility||markerRegistry[key].visibility==='searchTerrain')}/>
  </>;
}

export function leadLegendGroup(controls?:VisibilityGroup<LeadSwitch>):LegendGroup{
  return {key:'leads',title:'Leads',toggle:controls?.toggle,help:'An amber question mark identifies a lead. A number counts nearby leads. Groups of different kinds show the question mark alone with the count.',
    body:controls?<LeadRows controls={controls}/>:<DiscoveryRows keys={markers.leads}/>};
}

function SearchRows({controls}:{controls:VisibilityGroup<SearchSwitch>}){
  const {t}=useExplorerLanguage();
  return <>
    <LegendToggleRow symbol={null} label={t('Open search areas')} accessibleLabel={t('Open search areas')} {...controls.row('searchAreas')}/>
    <LegendToggleRow symbol={<svg width="32" height="24" aria-hidden="true"><rect x="3" y="3" width="26" height="18" stroke="#2f855a" fill="#2f855a" fillOpacity=".28"/></svg>}
      label={t('Searched ground')} accessibleLabel={t('Searched ground')} {...controls.row('searched')}/>
    <LegendToggleRow symbol={<PlaceArtworkSymbol artwork={markers.search[0]!} busted size={32}/>}
      label={t('Busted search areas')} accessibleLabel={t('Show busted search areas')} {...controls.row('bustedSearchAreas')}/>
    <DiscoveryRows keys={markers.search}/>
  </>;
}

export function discoveryLegendGroups(binding?:{settings:DiscoverySettings;write:(changes:Partial<DiscoverySettings>)=>void}):LegendGroup[]{
  const groups:LegendGroup[]=[];
  function controls<K extends keyof DiscoverySettings>(id:string,keys:K[],initially:(k:K)=>boolean){
    if(!binding)return;
    const {settings,write}=binding;
    return visibilityGroup(id,keys,key=>settings[key],visible=>{
      const changes:Partial<DiscoverySettings>={};
      for(const key of keys)changes[key]=visible.includes(key);
      write(changes);
    },initially);
  }
  if(markers.leads.length){
    const keys=new Set<LeadSwitch>();
    for(const key of markers.leads){
      const control=markerRegistry[key].visibility;
      if(control)keys.add(control);
    }
    groups.push(leadLegendGroup(controls('leads',[...keys,'bustedLeads'],key=>key!=='bustedLeads')));
  }
  if(markers.search.length){
    const search=controls<SearchSwitch>('search',['searchAreas','searched','bustedSearchAreas'],key=>key==='searchAreas');
    groups.push({key:'search',title:'Search areas',toggle:search?.toggle,
      body:search?<SearchRows controls={search}/>:<DiscoveryRows keys={markers.search}/>});
  }
  return groups;
}
