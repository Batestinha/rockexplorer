import {DiscoveryGroupSymbol} from './DiscoveryGroupSymbol.js';
import {leadArt,leadKeys,isLeadArtwork} from './map/lead-artwork.js';
import {PlaceArtworkSymbol} from './PlaceArtworkSymbol.js';
import {useLegendViewport,type LegendViewport} from './map/legend-viewport.js';
import {placeArtworkKeys,placeArtworkPresentation,WHEREABOUTS_LABEL} from './map/place-artwork.js';
import {LegendHelp} from './LegendHelp.js';
import type {ReactNode} from 'react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {MapLegend,LegendToggleRow,SectorAccessLegend,type ExplorerLegendContent,type LegendGroup,type LegendToggle} from './MapLegend.js';
import {PlaceSymbol,SketchOutlineSymbol,SketchRingSymbol,VeryRoughSymbol} from './PlaceSymbol.js';
import {VERY_ROUGH_METRES} from './climbing/very-rough.js';
import {DISCIPLINES,DISCIPLINE_COLORS,DISCIPLINE_LABELS} from './map/discipline-mix.js';
import {lifecyclePresentation,placeKindPresentation} from './map/presentation-registry.js';
import type {PlaceLifecycle} from './map/vocabulary.js';
import {DisciplineIcon} from './DisciplineIcon.js';

/**
 * The legend content both applications build. Each application supplies the state it has (which
 * kinds are shown, which switches it offers, its boundary colours) and appends its own groups; the
 * rows, symbols, wording and order of everything both apps show come from here.
 */
export type LegendPlaceKind='BOULDER'|'CLIFF'|'CLIMBING_FACILITY'|'SECTOR'|'AREA'|'REGION';
export const LEGEND_PLACE_KINDS:readonly LegendPlaceKind[]=Object.entries(placeKindPresentation)
  .filter(([,item])=>item.legendOrder!==null).sort(([,a],[,b])=>a.legendOrder!-b.legendOrder!).map(([kind])=>kind as LegendPlaceKind);
export type LegendContainerKind=Exclude<LegendPlaceKind,'BOULDER'|'CLIMBING_FACILITY'>;
export const LEGEND_PLACES_DESCRIPTION='Climbing gyms, natural climbing and the sectors, areas and regions that organise it.';
export const LEGEND_LIFECYCLE_DESCRIPTION='Counts appear at the upper right, development stages at the lower left and record status at the upper left. Colored rings show the discipline mix.';
/** What the rings around groups, regions, areas and sectors mean (user, 2026-11-12). */
export const DISCIPLINE_RING_DESCRIPTION='Each color shows a climbing discipline. Larger segments mean a greater share of the climbing at this place or in this group.';
export const SKETCH_RING_LABEL="Sketch position · unverified";
export const SKETCH_OUTLINE_LABEL='Sketch outline · unverified';
/** The legend row for a very rough sketch point; `{metres}` is VERY_ROUGH_METRES. */
export const VERY_ROUGH_LABEL='Very rough · >{metres} m uncertainty';
/** What a place panel says about a very rough sketch point (details.veryRough); `{metres}` is VERY_ROUGH_METRES. */
export const VERY_ROUGH_NOTICE='Very rough position: the sketch has more than {metres} m of horizontal uncertainty. The marker is drawn inside its sector; its real position is unverified.';
/** The translated very-rough text with the shared threshold in it. */
export const veryRoughText=(text:typeof VERY_ROUGH_LABEL|typeof VERY_ROUGH_NOTICE,t:(key:string)=>string)=>t(text).replace('{metres}',String(VERY_ROUGH_METRES));
export {WHEREABOUTS_LABEL} from './map/place-artwork.js';

export interface PlacesLegendOptions {
  viewport?:LegendViewport|undefined;
  /** Group title and introduction; the shared wording unless an application has a reason to differ. */
  title?:string|undefined;description?:string|undefined;
  /** Kinds shown as rows, in this order. */
  kinds?:readonly LegendPlaceKind[]|undefined;
  /** The group's own switch, and one per kind, when the application lets people hide them. */
  toggle?:LegendToggle|undefined;kindToggle?:((kind:LegendPlaceKind)=>LegendToggle|undefined)|undefined;
  /** Boundary colours of containers whose footprints the map draws. */
  containerColors?:Partial<Record<LegendContainerKind,string>>|undefined;
  /** Sector access rows: shown (true), hidden (false) or shown with a switch. */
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
  /** The lifecycle group, after the places and the application's groups; false to leave it out. */
  lifecycle?:LifecycleLegendOptions|false|undefined;
  /** Application groups placed between the places and the development stages. */
  groups?:readonly LegendGroup[]|undefined;
}

const toggleOf=(value:boolean|LegendToggle|undefined):LegendToggle|undefined=>typeof value==='object'?value:undefined;
const shown=(value:boolean|LegendToggle|undefined,fallback:boolean)=>value===undefined?fallback:value!==false;

function PlacesLegendBody(options:PlacesLegendOptions) {
  const {t}=useExplorerLanguage();
  const has=(key:string)=>!options.viewport||options.viewport.seen.has(key);
  const kinds=options.kinds??LEGEND_PLACE_KINDS,colors=options.containerColors??{},sketch=options.sketch!==false;
  const row=(symbol:ReactNode,label:string,toggle?:LegendToggle)=>toggle?<LegendToggleRow symbol={symbol} label={label} {...toggle}/>:<span className="legend-row">{symbol}<span>{label}</span></span>;
  return <>
    {kinds.map(kind=>{
      const color=kind==='BOULDER'||kind==='CLIMBING_FACILITY'||!has('boundary:'+kind)?undefined:colors[kind];
      return <div key={kind} data-legend-kind={kind}>
        {row(<><PlaceSymbol kind={kind} badge={false}/>{color?<i className="legend-container-boundary" aria-hidden="true" data-container-boundary={kind} style={{borderColor:color}}/>:null}</>,t(placeKindPresentation[kind].label),options.kindToggle?.(kind))}
        {kind==='BOULDER'&&sketch&&(has('sketch')||has('rough'))?<div className="legend-sub-rows">{has('sketch')&&<span className="legend-row"><SketchRingSymbol/><span>{t(SKETCH_RING_LABEL)}<LegendHelp label={t(SKETCH_RING_LABEL)}>{t(SKETCH_POSITION_HELP)}</LegendHelp></span></span>}
          {has('rough')&&<span className="legend-row"><VeryRoughSymbol/><span>{veryRoughText(VERY_ROUGH_LABEL,t)}<LegendHelp label={veryRoughText(VERY_ROUGH_LABEL,t)}>{veryRoughText(VERY_ROUGH_NOTICE,t)}</LegendHelp></span></span>}</div>:null}
        {kind==='SECTOR'&&sketch&&has('outline')?<div className="legend-sub-rows"><span className="legend-row"><SketchOutlineSymbol color={color}/><span>{t(SKETCH_OUTLINE_LABEL)}<LegendHelp label={t(SKETCH_OUTLINE_LABEL)}>{t(SKETCH_OUTLINE_HELP)}</LegendHelp></span></span></div>:null}
        {kind==='SECTOR'&&(shown(options.parking,true)||shown(options.approaches,true))?<SectorAccessLegend viewport={options.viewport} parking={shown(options.parking,true)} approaches={shown(options.approaches,true)} parkingToggle={toggleOf(options.parking)} approachesToggle={toggleOf(options.approaches)}/>:null}
      </div>;})}
    <DisciplineRingLegend viewport={options.viewport}/>
    {options.viewport?.seen.has('unknown-position')&&<span className="legend-row"><i aria-hidden="true" className="legend-unknown-position"/><span>{t('Position unknown')}</span></span>}
    {has('container')&&options.footer}
  </>;
}
/** The discipline ring colours, as the group and container markers draw them. */
export function DisciplineRingLegend({viewport}:{viewport?:LegendViewport|undefined}={}){
  const disciplines=DISCIPLINES.filter(key=>!viewport||viewport.seen.has('mix:'+key));
  const {t}=useExplorerLanguage();
  if(!disciplines.length)return null;
  return <div className="legend-discipline-rings" data-legend-rings="true">
    <span className="legend-label-help">{t('Climbing mix')}<LegendHelp label={t('Climbing mix')}>{t(DISCIPLINE_RING_DESCRIPTION)}</LegendHelp></span>
    {disciplines.map(discipline=><span className="legend-row" key={discipline} data-discipline={discipline}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22"><circle cx="11" cy="11" r="8" fill="#ffffff" stroke={DISCIPLINE_COLORS[discipline]} strokeWidth="4"/></svg>
      <DisciplineIcon discipline={discipline} size={22}/>
      <span>{t(DISCIPLINE_LABELS[discipline])}</span></span>)}
  </div>;
}
/** The places group: kinds, boundaries, the sketch tier and sector access, the same in every application. */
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

/** Build the legend's content: places, the application's groups, development stages, then the map's own sections. */
export function explorerLegendContent({places={},lifecycle={},groups=[],...rest}:ExplorerLegendInput):ExplorerLegendContent {
  return {...rest,groups:[
    ...(places===false?[]:[placesLegendGroup({...places,viewport:rest.viewport})]),
    ...groups,
    ...(lifecycle===false?[]:[lifecycleLegendGroup(lifecycle)]),
  ]};
}

export const SKETCH_POSITION_HELP="The guide's sketch gives the arrangement. The real position has not been verified.";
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

function DiscoveryRows({viewport,search=false}:{viewport?:LegendViewport|undefined;search?:boolean}){
  const {t}=useExplorerLanguage();
  const keys=search?placeArtworkKeys.filter(key=>placeArtworkPresentation[key].role==='SEARCH'):leadKeys;
  const family=search?'search':'lead';
  return <>
    {keys.map(key=>{
      const label=t(key==='LEAD'?'Lead or mixed group':isLeadArtwork(key)?leadArt[key].label:placeArtworkPresentation[key].label);
      if(viewport&&!viewport.seen.has(family+':'+key)&&!viewport.seen.has('busted-'+family+':'+key))return null;
      return <div key={key}>
        {(!viewport||viewport.seen.has(family+':'+key))&&<span className="legend-row"><PlaceArtworkSymbol artwork={key} size={32}/><span>{label}</span></span>}
        {viewport?.seen.has('busted-'+family+':'+key)&&<span className="legend-row"><PlaceArtworkSymbol artwork={key} size={32} busted/><span>{label} · {t('Busted')}</span></span>}
      </div>;
    })}
    {search&&viewport?.seen.has('search:group')&&<span className="legend-row"><DiscoveryGroupSymbol family="SEARCH_AREA"/><span>{t('Search areas')}</span></span>}
    {!search&&leadKeys.filter(key=>viewport?.seen.has('cluster:'+key)).map(key=><span className="legend-row" key={key}>
      <DiscoveryGroupSymbol family="OPPORTUNITY" artwork={key}/><span>{t(key==='LEAD'?'Lead or mixed group':leadArt[key].label)}</span></span>)}
  </>;
}
export function leadLegendGroup(viewport?:LegendViewport):LegendGroup{
  return {key:'leads',title:'Leads',help:'An amber question mark identifies a lead. A number counts nearby leads. Groups of different kinds show the question mark alone with the count.',body:<DiscoveryRows viewport={viewport}/>};
}

export function discoveryLegendGroups(viewport:LegendViewport,leads:boolean):LegendGroup[]{
  const groups:LegendGroup[]=[];
  const seen=[...viewport.seen];
  if(leads&&seen.some(key=>/^(lead|cluster|busted-lead):/.test(key)))groups.push(leadLegendGroup(viewport));
  if(seen.some(key=>/^(search|busted-search):/.test(key)))groups.push({key:'search',title:'Search areas',body:<DiscoveryRows viewport={viewport} search/>});
  return groups;
}

/** Observe viewport changes inside the disclosure so they don't rebuild the map. */
export function ViewportLegend({map,open,onOpenChange,input,leads}:{
  map:import('maplibre-gl').Map|undefined;open:boolean;onOpenChange:(open:boolean)=>void;
  input:ExplorerLegendInput;leads:boolean;
}){
  const viewport=useLegendViewport(map,open);
  const groups=open?[...(input.groups??[]),...discoveryLegendGroups(viewport,leads)]:[];
  return <MapLegend open={open} onOpenChange={onOpenChange} content={explorerLegendContent({...input,viewport,groups})}/>;
}
