import {OUTDOOR_ROAD_COLORS,OUTDOOR_VISIBILITY,OUTDOOR_VIA_FERRATA,OUTDOOR_SURFACE_DASH,OUTDOOR_PAVED_SURFACES,OUTDOOR_UNPAVED_SURFACES,OUTDOOR_WAY_COLORS} from './vocabulary.js';
import type {ExpressionSpecification} from 'maplibre-gl';

// Context and detailed OSM geometry use one scale, including at the edge of
// coverage and in saved packs containing only the older context archive.
export {mapWayWidth} from './primitives.js';

// Quiet roads at regional scale. Keep route colours intact for navigation.
export const mapRoadOpacity:ExpressionSpecification=['interpolate',['linear'],['zoom'],10,.55,13,1]

export function mapRoadColor(highway:ExpressionSpecification):ExpressionSpecification {
  return ['match',highway,...Object.entries(OUTDOOR_ROAD_COLORS).filter(([kind])=>kind!=='other')
    .flatMap(([kind,color])=>[[kind,kind+'_link'],color]),OUTDOOR_ROAD_COLORS.other] as ExpressionSpecification;
}
export function mapTrailWidth(scale=1):ExpressionSpecification {
  return ['interpolate',['linear'],['zoom'],10,1.8*scale,14,3*scale,18,4*scale];
}
export const mapTrailVisibility:ExpressionSpecification=['match',['get','trail_visibility'],
  ['excellent','good'],'clear',['intermediate','bad','horrible','no'],'faint','unknown'];
/** Use constant dash arrays in separate filtered layers. MapLibre's feature-driven
 * dash attributes store the period as Uint16, truncating scaled casing periods. */
export function mapTrailDash(ferrata=false,scale=1,visibility:keyof typeof OUTDOOR_VISIBILITY='unknown'):number[] {
  return (ferrata?OUTDOOR_VIA_FERRATA.dash:OUTDOOR_VISIBILITY[visibility]).map(n=>n/scale);
}
export const mapSurfaceKind:ExpressionSpecification=['case',
  ['any',['in',['coalesce',['get','access'],''],['literal',['private','no']]],['in',['coalesce',['get','foot'],''],['literal',['private','no']]]],'restricted',
  ['in',['get','surface'],['literal',[...OUTDOOR_PAVED_SURFACES]]],'paved',
  ['in',['get','surface'],['literal',[...OUTDOOR_UNPAVED_SURFACES]]],'unpaved','unknown'];
export const mapSurfaceColor:ExpressionSpecification=['match',mapSurfaceKind,...Object.entries(OUTDOOR_WAY_COLORS).flat(),OUTDOOR_WAY_COLORS.unknown] as ExpressionSpecification;
export const mapSurfaceDash:ExpressionSpecification=['match',mapSurfaceKind,...Object.entries(OUTDOOR_SURFACE_DASH).flatMap(([key,dash])=>[key,['literal',dash]]),['literal',OUTDOOR_SURFACE_DASH.unknown]] as ExpressionSpecification;
