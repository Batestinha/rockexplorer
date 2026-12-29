import {MARKER_IMAGE_PIXELS} from '@topomare/rockexplorer/map/place-artwork'
import {PinLayout,reservePlace} from '@topomare/rockexplorer/map/marker-layout'
import {mapSourceFeatures} from '@topomare/rockexplorer/map/source-data'
import type {GeoJSONSource,Map as LibreMap} from 'maplibre-gl'
/** The shared map's own marker pictures, as page images: a pin is the marker its place has everywhere else. */
const pictures=new Map<string,{url:string;scale:number}>()
export function picture(id:string,make:()=>ImageData){
  let url=pictures.get(id)
  if(!url){
    const image=make(),canvas=document.createElement('canvas')
    canvas.width=image.width;canvas.height=image.height
    canvas.getContext('2d')?.putImageData(image,0,0)
    url={url:canvas.toDataURL(),scale:canvas.width/MARKER_IMAGE_PIXELS}
    if(pictures.size>600)pictures.clear()
    pictures.set(id,url)
  }
  return url
}

// A 44px button retains its hit area and dashed/pending outline. Its
// pseudo-element paints the whole sprite, including the outer slots.
export function paintPin(el:HTMLElement,image:{url:string;scale:number},size:number){
  el.style.backgroundImage='url('+image.url+')'
  el.style.setProperty('--pin-width',size*image.scale+'px')
}
export function localLayout(map:LibreMap){
  const {clientWidth,clientHeight}=map.getContainer()
  const layout=new PinLayout(clientWidth,clientHeight,map)
  for(const f of mapSourceFeatures(map.getSource<GeoJSONSource>('rockdev-places'))){
    reservePlace(layout,map,f)
  }
  return layout
}
