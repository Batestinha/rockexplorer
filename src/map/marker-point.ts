import type {MapHit} from './map-hits.js'

// MapLibre can return array properties encoded as JSON on a rendered feature.
export function markerPair(raw:unknown):[number,number]|undefined {
  let pair=raw
  if(typeof pair==='string')try{pair=JSON.parse(pair)}catch{return}
  if(Array.isArray(pair)&&pair.length===2&&Number.isFinite(pair[0])&&Number.isFinite(pair[1]))
    return pair as [number,number]
}

/** Tile geometry may round distinct points together. Only the original marker
 * anchors can establish coincidence, and a layout offset can move a glyph. */
export function coincidentPlaceMarkers(hits:readonly MapHit[]):boolean {
  if(hits.length<2)return false
  let first:[number,number]|undefined
  for(const hit of hits){
    if(hit.kind!=='PLACE'||!hit.marker||hit.geometry.type!=='Point')return false
    const p=hit.properties
    const point=markerPair(p?.markerPoint)
    if(!point||Math.abs(point[0])>180||Math.abs(point[1])>90)return false
    const offset=p?.groupOffset??p?.offset
    if(p?.shifted||(offset!==undefined&&!markerPair(offset)?.every(n=>n===0)))return false
    if(first&&(point[0]!==first[0]||point[1]!==first[1]))return false
    first=point
  }
  return true
}
