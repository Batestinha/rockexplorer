import type {SourceSpecification} from 'maplibre-gl';
export type PlaceKind='REGION'|'AREA'|'SECTOR'|'BOULDER'|'CLIFF'|'CLIMBING_FACILITY'|'SEARCH_AREA'|'PLACE';
/** Scouted was retired on 2026-11-12 (user: a dead concept; no place ever used it). It stays a legacy wire value that
 * reads as Potential and is listed nowhere (presentation-registry lifecyclePresentation). */
export type PlaceLifecycle='POTENTIAL_UNVISITED'|'SCOUTED'|'BUSTED'|'DEVELOPMENT_STARTED'|'DEVELOPMENT_ADVANCED'|'ARCHIVED';
export type AreaArtwork='COMPLEX_CLUSTER'|'ROCKFALL_RECEIVING'|'EXPOSED_BEDROCK'|'UNCLASSIFIED';
/** What a search area searches for decides its marker: a boulder or a cliff in the magnifying glass. */
export type SearchAreaTarget='BOULDERS'|'CLIFFS';
export type SearchAreaPresentation={origin:string;areaType?:AreaArtwork|null|undefined;target?:SearchAreaTarget|undefined};
export type CandidateMarkerPresentation={candidateKind:'POTENTIAL_CLIFF'|'CLIMBING_FEATURE'|'BOULDER'|'LOW_CLIFF'|'SCOUTING_AREA'|'CLIFF_TO_APRON';
  areaType?:AreaArtwork|undefined;status:PlaceLifecycle|'UNREVIEWED'};
export type TrailClass='PATH'|'FOOTWAY'|'TRACK'|'BRIDLEWAY'|'STEPS'|'UNPAVED_ROAD';
export type TrailAccessClass=string;
export type PoiCategory='OUTDOORS'|'TRANSPORT'|'FACILITIES'|'FOOD'|'STAY'|'OTHER';
export const ROCKDEV_POI_CATEGORIES=['OUTDOORS','TRANSPORT','FACILITIES','FOOD','STAY','OTHER'] as const;

/** Presentation descriptors. Applications supply storage, authorization and tile transport. */
export type MapSource={
  sourceId:string;sourceVersion:string;kind:string;role:string;
  minimumZoom:number;maximumZoom:number;coverage:GeoJSON.Polygon|GeoJSON.MultiPolygon;
  archiveUrl?:string|undefined;sourceLayer?:string|undefined;vectorSchema?:string|undefined;
  initialOpacity?:number|undefined;tileSize?:number|undefined;encoding?:string|undefined;
  outdoorContract?:string|undefined;labelSchema?:string|undefined;
  resolutionClass?:string|undefined;nativeResolutionMetres?:number|undefined;terrainPurpose?:string|undefined;
};
export type OutdoorVectorSource=MapSource&{archiveUrl:string;outdoorContract:string};
export type MapCatalog={sources:readonly MapSource[]};
export type MapStylePorts={
  source:(source:MapSource)=>SourceSpecification;
  available?:(source:MapSource)=>boolean;
  glyphs?:string|undefined;
  hillshade?:boolean|undefined;
};
