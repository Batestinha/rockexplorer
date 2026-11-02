import {MAP_OBJECT_ZOOMS} from './zoom-levels.js';
/** Dense regional vectors start where their tiles are small enough for both
 * transports. Keep the overview beneath them until that same zoom. */
export function displayedSourceMinimumZoom(source:{minimumZoom?:number;minzoom?:number;role:string;outdoorContract?:unknown}):number {
  return Math.max(source.minimumZoom??source.minzoom??0,source.role==='OUTDOOR_DETAIL'||source.outdoorContract?MAP_OBJECT_ZOOMS.outdoorDetail:
    source.role==='TRAIL_OVERLAY'?MAP_OBJECT_ZOOMS.trails:source.role==='AUTHORITY_ROUTES'?MAP_OBJECT_ZOOMS.officialRoutes:0);
}
