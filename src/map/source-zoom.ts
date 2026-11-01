/** Dense regional vectors start where their tiles are small enough for both
 * transports. Keep the overview beneath them until that same zoom. */
export function displayedSourceMinimumZoom(source:{minimumZoom?:number;minzoom?:number;role:string;outdoorContract?:unknown}):number {
  return Math.max(source.minimumZoom??source.minzoom??0,source.role==='OUTDOOR_DETAIL'||source.outdoorContract?10:
    source.role==='TRAIL_OVERLAY'||source.role==='AUTHORITY_ROUTES'?9:0);
}
