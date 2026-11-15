import {MAP_OBJECT_ZOOMS} from './zoom-levels.js';
import {OUTDOOR_ROAD_COLORS,OUTDOOR_WAY_COLORS,outdoorWayFacts} from './outdoor-presentation.js';
// Published Protomaps `roads` kinds. Paths remain the independent trail layer;
// railways, ferries and aerialways must not masquerade as roads.
export const OSM_ROAD_KINDS=['highway','major_road','minor_road'] as const;
export const OSM_ROAD_MIN_ZOOM=MAP_OBJECT_ZOOMS.roads;
export const OSM_ROAD_CASING=OUTDOOR_WAY_COLORS.unknown;
export const OSM_ROAD_COLORS={highway:OUTDOOR_ROAD_COLORS.motorway,major_road:OUTDOOR_ROAD_COLORS.primary,minor_road:OUTDOOR_ROAD_COLORS.other} as const;
export function isOsmRoad(properties:Record<string,unknown>){return (OSM_ROAD_KINDS as readonly string[]).includes(String(properties.kind));}
export function osmRoadStyle(properties:Record<string,unknown>){
  return outdoorWayFacts({...properties,highway:properties.highway??properties.kind_detail??(properties.kind==='highway'?'motorway':properties.kind==='major_road'?'primary':'residential')});
}
