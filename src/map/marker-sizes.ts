export const OPPORTUNITY_SCALE=.9
export const markerStops = [[8,32],[10,36],[13,40],[15,44]] as const
export const MARKER_SIZE = {regionZoom:8, region:32, detailZoom:15, detail:44, selectedScale:1.2} as const
export function markerDisplaySize(zoom:number, selected=false) {
  let size:number=markerStops[0][1]
  for(let i=1;i<markerStops.length;i++) {
    const [z,s]=markerStops[i]!, [prev,p]=markerStops[i-1]!
    if(zoom<=prev)break
    size=p+(s-p)*Math.min(1,(zoom-prev)/(z-prev))
  }
  return size*(selected?MARKER_SIZE.selectedScale:1)
}
export function footprintAt(zoom:number, lead=false, group=false) {
  const size=markerDisplaySize(zoom)
  return group?Math.max(40,size):lead?size*OPPORTUNITY_SCALE:size
}
export type MarkerDetail='identity'|'stage'|'full'
export const markerDetail=(zoom:number,selected=false):MarkerDetail=>selected||zoom>=15?'full':zoom>=13?'stage':'identity'
