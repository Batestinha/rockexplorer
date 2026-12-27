import type {Item,Point} from './records'

// Screen-only discovery. Never synthesize child positions or supply navigation geometry.
export const placeKinds=['REGION'] as const
export const pinZoom={REGION:6}
export type RegionHint={name:string;point:Point;purpose:'BROWSE_ONLY'}
export type Place=Pick<Item,'id'|'kind'|'name'|'parentId'|'geometry'|'extent'> & {
  lifecycle?:string
  details?:{regionLocality?:RegionHint}
}
export interface DisplayPin {id:string;name:string;kind:'REGION';anchor:string;display:Point;stage?:string}
export function displayPins(places:Place[]):DisplayPin[]{
  const pins:DisplayPin[]=[]
  for(const item of places){
    const hint=item.details?.regionLocality
    if(item.kind!=='REGION'||item.geometry||item.extent||item.lifecycle==='ARCHIVED'||
       hint?.purpose!=='BROWSE_ONLY'||!hint.name?.trim()||!Array.isArray(hint.point))continue
    const [lon,lat]=hint.point
    if(!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lon)>180||Math.abs(lat)>90)continue
    pins.push({id:item.id,name:item.name,kind:'REGION',anchor:hint.name,display:[lon,lat],
      ...(item.lifecycle?{stage:item.lifecycle}:{})})
  }
  return pins
}
