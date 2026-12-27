/** Widths are samples at zoom 14. Tertiary roads have a secondary's width
 * and a local road's ink. Context tiles and outdoor tiles use the same key. */
export const OUTDOOR_ROAD_COLORS={motorway:'#e87554',trunk:'#efc449',primary:'#efc449',secondary:'#e2d7b6',other:'#fffdf7'} as const;
export const roadClasses=[
  {id:'motorway',label:'Motorway',highways:['motorway','motorway_link'],width:7,color:OUTDOOR_ROAD_COLORS.motorway},
  {id:'main',label:'Main road',highways:['trunk','trunk_link','primary','primary_link'],width:5.5,color:OUTDOOR_ROAD_COLORS.primary},
  {id:'secondary',label:'Secondary road',highways:['secondary','secondary_link'],width:4,color:OUTDOOR_ROAD_COLORS.secondary},
  {id:'tertiary',label:'Tertiary road',highways:['tertiary','tertiary_link'],width:4,color:OUTDOOR_ROAD_COLORS.other},
  {id:'track',label:'Track',highways:['track'],width:3,color:OUTDOOR_ROAD_COLORS.other},
] as const;
export const roadCasingWidth=2.4;
export const localRoad={id:'local',label:'Local road or street',width:2.5,color:OUTDOOR_ROAD_COLORS.other} as const;
export function roadClass(highway:unknown){
  return roadClasses.find(road=>road.highways.some(tag=>tag===highway))??localRoad;
}
export const contextRoads={highway:'motorway',major_road:'primary',minor_road:'residential'} as const;
