// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import type { RockdevPoiCategory } from './rockdev-map-preferences.js';
export const OUTDOOR_DIFFICULTIES=[
  {tag:'hiking',grade:1,color:'#d5ad16',label:'T1 · Hiking'},
  {tag:'mountain_hiking',grade:2,color:'#2676c8',label:'T2 · Mountain hiking'},
  {tag:'demanding_mountain_hiking',grade:3,color:'#d44138',label:'T3 · Demanding mountain hiking'},
  {tag:'alpine_hiking',grade:4,color:'#ed7b1a',label:'T4 · Alpine hiking'},
  {tag:'demanding_alpine_hiking',grade:5,color:'#c02672',label:'T5 · Demanding alpine hiking'},
  {tag:'difficult_alpine_hiking',grade:6,color:'#242424',label:'T6 · Difficult alpine hiking'},
] as const;

export const OUTDOOR_NEUTRAL='#826a50';

export const OUTDOOR_VIA_FERRATA={color:'#a344c9',width:3,label:'Via ferrata'} as const;

const ferrataGrades=Array.from({length:7},(_,grade)=>[String(grade),grade+'+',grade+'-']).flat();

/** Fixed protection alone also occurs on hiking paths. Only explicit ferrata
 * tagging identifies a ferrata; relation membership can include approach paths. */
export function isViaFerrata(p:Record<string,unknown>):boolean {
  return p.highway==='via_ferrata'||p.ferrata==='yes'||
    ferrataGrades.includes(String(p.via_ferrata_scale??''));
}

export const OUTDOOR_WAY_COLORS={restricted:'#ac7772',paved:'#92928b',unpaved:'#a89275',unknown:'#b8b2a7'} as const;

export const OUTDOOR_ROAD_COLORS={motorway:'#eab47b',trunk:'#f4d399',primary:'#f4d399',secondary:'#fff4d5',other:'#fffdf5'} as const;

export const OUTDOOR_VISIBILITY={clear:[8,2],faint:[2,4],unknown:[6,2,1,2]} as const;

export const OUTDOOR_POI_GROUPS:Record<RockdevPoiCategory,readonly string[]>={
  OUTDOORS:['beach','bare_rock','rock','stone','peak','cave_entrance','viewpoint','waterfall','spring','saddle','cliff','nature_reserve','tree','ridge'],
  TRANSPORT:['parking','bicycle_parking','bus_stop','bus_station','station','halt','ferry_terminal','taxi','airport','aerodrome'],
  FACILITIES:['drinking_water','water_point','toilets','shower','picnic_site','shelter','information','clinic','hospital','pharmacy','police'],
  FOOD:['restaurant','cafe','fast_food','bar','pub','supermarket','convenience','bakery','ice_cream'],
  STAY:['hotel','hostel','guest_house','motel','apartment','camp_site','caravan_site','alpine_hut'],OTHER:[],
};

export function outdoorPoiCategory(kind:string,properties:Record<string,unknown>={}):RockdevPoiCategory {
  if(properties.shop&&properties.shop!=='no'&&!properties.amenity&&!properties.tourism&&!properties.historic&&!properties.natural)return 'FOOD';
  return (Object.entries(OUTDOOR_POI_GROUPS).find(([,kinds])=>kinds.includes(kind))?.[0] as RockdevPoiCategory|undefined)??'OTHER';
}

export const OUTDOOR_PICTOGRAMS={
  mountain:'M3 21L10 6l4 8 3-5 8 12ZM7 13l3 2 3-2',
  water:'M14 3C12 7 6 13 6 18a8 8 0 0 0 16 0c0-5-6-11-8-15Z',
  tree:'M14 3L5 14h5l-6 7h20l-6-7h5ZM14 21v5',
  cave:'M3 23L7 9l7-5 8 7 3 12H3Zm6 0v-8l5-4 5 4v8',
  view:'M2 14s5-8 12-8 12 8 12 8-5 8-12 8S2 14 2 14Zm8 0a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  parking:'M10 25V4h6a6 6 0 0 1 0 12h-6',
  food:'M6 3v8m4-8v8M3 3v8a4 4 0 0 0 7 0M7 15v11M22 3v23m0-23c-6 3-6 12 0 12',
  bed:'M3 24V6m0 13h22v5m0-5V10H12v9M5 10h5v6H5Z',
  facility:'M14 6v2m0 4v11M4 4h20v22H4Z',
  landmark:'M14 3L3 11h22ZM5 13v10m6-10v10m6-10v10m6-10v10M2 26h24',
  gate:'M4 4v23M24 4v23M4 8h20v12H4m0-12l20 12',
} as const;

export type OutdoorIcon=keyof typeof OUTDOOR_PICTOGRAMS;

export function outdoorPoiIcon(kind:string,properties:Record<string,unknown>={}):OutdoorIcon {
  if(['spring','waterfall','drinking_water','water_point'].includes(kind))return 'water';
  if(kind==='tree')return 'tree';if(kind==='cave_entrance')return 'cave';if(kind==='viewpoint')return 'view';
  if(['gate','lift_gate','kissing_gate','stile','bollard'].includes(kind))return 'gate';
  return {OUTDOORS:'mountain',TRANSPORT:'parking',FACILITIES:'facility',FOOD:'food',STAY:'bed',OTHER:'landmark'}[outdoorPoiCategory(kind,properties)] as OutdoorIcon;
}

const paths=new Set(['path','footway','pedestrian','steps','bridleway','cycleway','track']);

export const OUTDOOR_PAVED_SURFACES=['paved','asphalt','concrete','concrete:lanes','concrete:plates','paving_stones','sett','cobblestone','metal','wood'] as const;

export const OUTDOOR_UNPAVED_SURFACES=['unpaved','gravel','fine_gravel','compacted','ground','dirt','earth','grass','sand','rock','pebblestone','mud','woodchips'] as const;

const paved=new Set<string>(OUTDOOR_PAVED_SURFACES),unpaved=new Set<string>(OUTDOOR_UNPAVED_SURFACES);

export function outdoorWayFacts(p:Record<string,unknown>){
  const highway=String(p.highway??({PATH:'path',TRACK:'track',FOOTWAY:'footway',BRIDLEWAY:'bridleway',STEPS:'steps',UNPAVED_ROAD:'service'}[String(p.trailClass) as 'PATH']??p.kind??''));
  const difficulty=OUTDOOR_DIFFICULTIES.find(d=>d.tag===p.sac_scale);
  const visibility=['excellent','good'].includes(String(p.trail_visibility))?'clear':['intermediate','bad','horrible','no'].includes(String(p.trail_visibility))?'faint':'unknown';
  const surface=paved.has(String(p.surface))?'paved':unpaved.has(String(p.surface))?'unpaved':'unknown';
  const track=/^grade[1-5]$/u.test(String(p.tracktype))?Number(String(p.tracktype).slice(-1)):null;
  const restricted=['private','no'].includes(String(p.access))||['private','no'].includes(String(p.foot))||['PRIVATE','PROHIBITED'].includes(String(p.accessClass));
  const viaFerrata=isViaFerrata(p),trail=viaFerrata||paths.has(highway);
  return {highway,trail,viaFerrata,viaFerrataGrade:viaFerrata?String(p.via_ferrata_scale??''):null,difficulty:difficulty?.grade??null,visibility,surface,track,restricted,
    casing:OUTDOOR_WAY_COLORS[restricted?'restricted':surface],
    color:viaFerrata?OUTDOOR_VIA_FERRATA.color:difficulty?.color??(trail?OUTDOOR_NEUTRAL:OUTDOOR_ROAD_COLORS[highway.replace(/_link$/u,'') as keyof typeof OUTDOOR_ROAD_COLORS]??OUTDOOR_ROAD_COLORS.other),width:viaFerrata?OUTDOOR_VIA_FERRATA.width:['motorway','trunk','primary'].includes(highway)?4:['secondary','tertiary'].includes(highway)?3.5:highway==='track'?3:2.5,
    dash:trail?OUTDOOR_VISIBILITY[visibility]:[1,0] as readonly number[]};
}
