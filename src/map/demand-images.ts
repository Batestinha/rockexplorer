import {MARKER_IMAGE_CSS_PIXELS} from './place-artwork.js';
import type {Map as LibreMap} from 'maplibre-gl';
type Factory=()=>ImageData|undefined;
type Recipe={create:Factory;pixelRatio:number};
type Registry={factories:Map<string,Recipe>;used:Set<string>};
const registries=new WeakMap<LibreMap,Registry>();

/** Register recipes cheaply; rasterize only images requested by visible tiles.
 * Styles may discard their images, so a subsequent missing event recreates them.
 * Artwork decoding refreshes only sprites this map has actually used. */
export function installDemandImages(map:LibreMap,factories:ReadonlyMap<string,Factory>,replace=false,pixelRatio=2):void {
  let registry=registries.get(map);
  if(!registry){
    registry={factories:new Map(),used:new Set()};registries.set(map,registry);
    const current=registry;
    const missing=({id}:{id:string})=>{
      const recipe=current.factories.get(id);if(!recipe||map.hasImage(id))return;
      const image=recipe.create();if(!image)return;
      current.used.add(id);map.addImage(id,image,{pixelRatio:recipe.pixelRatio});
    };
    const remove=()=>{map.off('styleimagemissing',missing);map.off('remove',remove);registries.delete(map);};
    map.on('styleimagemissing',missing);map.on('remove',remove);
  }
  for(const [id,create] of factories)registry.factories.set(id,{create,pixelRatio});
  if(replace)for(const id of registry.used){
    const create=factories.get(id);if(create&&map.hasImage(id)){const image=create();if(image)map.updateImage(id,image);}
  }
}

// A MapView draws its visible faces in SVG. Keep image adapters for standalone
// map consumers that do not mount a vector surface.
type Target=(id:string)=>[number,number]|undefined;
const vectorTargets=new WeakMap<LibreMap,Target>();
export function enableVectorTargets(map:LibreMap,target:Target){
  vectorTargets.set(map,target);
}

// MapLibre samples the sprite atlas bilinearly. Filtering the large artwork
// down to the display density first keeps small type and arcs from breaking
// into jagged pixels. Preserve CSS dimensions, offsets and hit boxes.
export function installMarkerImages(map:LibreMap, factories:ReadonlyMap<string,Factory>, replace=false) {
  const target=vectorTargets.get(map)
  const boxes=new Map<string,Factory>()
  const divisor=(map.getPixelRatio?.()??globalThis.devicePixelRatio)>1?3:5
  const scaled=new Map<string,Factory>()
  for(const [id,create] of factories){
    const size=target?.(id)
    if(size){
      boxes.set(id,()=>new ImageData(...size))
      continue
    }
    scaled.set(id,()=>{
      const image=create()
      if(!image)return
      const src=document.createElement('canvas'),out=document.createElement('canvas')
      src.width=image.width;src.height=image.height
      src.getContext('2d')!.putImageData(image,0,0)
      out.width=image.width/divisor;out.height=image.height/divisor
      const c=out.getContext('2d')!
      c.imageSmoothingQuality='high'
      c.drawImage(src,0,0,out.width,out.height)
      return c.getImageData(0,0,out.width,out.height)
    })
  }
  if(boxes.size)installDemandImages(map,boxes,false,40/MARKER_IMAGE_CSS_PIXELS)
  if(scaled.size)installDemandImages(map,scaled,replace,2/divisor)
}
