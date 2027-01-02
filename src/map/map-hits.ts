import {outdoorPoiCategory,outdoorPoiIcon,isViaFerrata} from './vocabulary.js';
export type MapHitKind='AUTHORED_TRAIL'|'AUTHORITY_ROUTE'|'PLACE'|'CANDIDATE'|'ROAD'|'TRAIL'|'POI'|'APPROACH'|'PARKING'|'SCAN_CELL'|'BUILDING';
/** marker: the hit came from a tapped symbol (place, candidate or parking marker), not a line, area or basemap feature. */
export type MapHit={key:string;kind:MapHitKind;id:string;name:string;objectType:string;stage?:string;context?:string;
  geometry:GeoJSON.Geometry;properties?:Record<string,unknown>;activate?:()=>void;marker?:boolean;
  /** Only this place's name was hit, not its marker: a name reaches well beyond its own marker and may lie over another one. */
  label?:boolean};
export type MapHitCollection={hits:MapHit[];truncated:boolean;coordinate?:[number,number];zoom?:number;contextPlaceId?:string};
export const MAXIMUM_MAP_HITS=1000;
export function collectMapHits(hits:readonly MapHit[],options:Omit<MapHitCollection,'hits'|'truncated'>&{truncated?:boolean}={}):MapHitCollection {
  const unique=new Map<string,MapHit>();let truncated=!!options.truncated;
  for(const hit of hits){
    const previous=unique.get(hit.key);
    // A footprint may be encountered before its clustered marker. Preserve
    // that marker hit so marker preference does not drop a cluster member.
    if(previous){if(hit.marker&&!previous.marker){const {label:_name,...found}=previous;unique.set(hit.key,{...found,marker:true});}continue;}
    if(unique.size>=MAXIMUM_MAP_HITS){truncated=true;break;}unique.set(hit.key,hit);
  }
  return {...options,hits:[...unique.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.key.localeCompare(b.key)),truncated};
}
export const markerHit=(hit:MapHit):MapHit=>({...hit,marker:true});
/** Map apps let a tapped marker win over the road, trail or footprint beneath it: when markers were hit,
 * only they are offered (one marker opens directly), otherwise every hit is. A marker also wins over the name of
 * another place that happens to lie across it: a click in the middle of a sector's marker opens that sector and does
 * not ask which of two places was meant (user, 2027-01-02). Where only names were hit, they are offered. */
export function preferMarkerHits(collection:MapHitCollection):MapHitCollection {
  const markers=collection.hits.filter(hit=>hit.marker);
  if(markers.length)return {...collection,hits:markers};
  const names=collection.hits.filter(hit=>hit.label);
  return names.length?{...collection,hits:names}:collection;
}
export function osmMapHit(kind:'ROAD'|'TRAIL'|'POI'|'BUILDING',id:string,geometry:GeoJSON.Geometry,properties:Record<string,unknown>,activate?:()=>void):MapHit {
  const ferrata=(kind==='ROAD'||kind==='TRAIL')&&isViaFerrata(properties);
  if(ferrata)kind='TRAIL';
  const objectType=ferrata?'Via ferrata':kind;
  if(kind==='POI'&&properties.category)properties={...properties,category:outdoorPoiCategory(String(properties.kind??''),properties),icon:outdoorPoiIcon(String(properties.kind??''),properties)};
  const raw=properties['@relation_id']?'relation/'+String(properties['@relation_id']):properties['@id']?String(properties['@type']??'way')+'/'+String(properties['@id']):properties.osmWayId??properties.osm_id??properties.id??id;
  // Anonymous vector features must not collapse into one empty-ID entry. Tile
  // clipping can duplicate a feature, so prefer its published OSM ID whenever present.
  const identity=String(raw||geometryIdentity(geometry)),key=(kind==='ROAD'||kind==='TRAIL'?'osm:way:':`osm:${kind.toLowerCase()}:`)+identity;
  return {key,kind,id:identity,name:String(properties.label_text||properties.name||properties['name:pt']||properties.ref||(ferrata?objectType:properties.kind)||kind),objectType,
    context:'OpenStreetMap',geometry,properties,...(activate?{activate}:{})};
}
function geometryIdentity(geometry:GeoJSON.Geometry):string {
  const value=JSON.stringify(geometry);let hash=2166136261;
  for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619);
  return 'geometry:'+value.length+':'+(hash>>>0).toString(16);
}
export function geometryCoordinates(geometry:GeoJSON.Geometry):[number,number][]{
  if(geometry.type==='GeometryCollection')return geometry.geometries.flatMap(geometryCoordinates);
  const points:[number,number][]=[];
  const visit=(value:unknown):void=>{if(!Array.isArray(value))return;
    if(typeof value[0]==='number'&&typeof value[1]==='number'){if(Number.isFinite(value[0])&&Number.isFinite(value[1]))points.push([value[0],value[1]]);}
    else value.forEach(visit);};visit(geometry.coordinates);return points;
}
export function mapHitBounds(hits:readonly MapHit[]):[[number,number],[number,number]]|undefined {
  const points=hits.flatMap(hit=>geometryCoordinates(hit.geometry));if(!points.length)return;
  let w=Infinity,s=Infinity,e=-Infinity,n=-Infinity;for(const [x,y] of points){w=Math.min(w,x);e=Math.max(e,x);s=Math.min(s,y);n=Math.max(n,y);}
  return [[w,s],[e,n]];
}
export function reconcileMapHitCollection(collection:MapHitCollection,resolve:(hit:MapHit)=>MapHit|undefined):MapHitCollection {
  const hits=collection.hits.flatMap(hit=>{const current=resolve(hit);return current?[current]:[];});
  return hits.length===collection.hits.length&&hits.every((hit,i)=>hit===collection.hits[i])?collection:{...collection,hits};
}
/** Preserve identity for unchanged React state, but refresh source facts and
 * geometry when a previously clicked feature is edited or reclassified. */
export function refreshMapHit(previous:MapHit,next:MapHit|undefined):MapHit|undefined {
  if(!next)return;
  const {activate:oldAction,...oldFacts}=previous,{activate:newAction,...newFacts}=next;
  return JSON.stringify(oldFacts)===JSON.stringify(newFacts)?previous:{...next,...(!newAction&&oldAction?{activate:oldAction}:{})};
}
