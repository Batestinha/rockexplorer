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

// MapLibre samples the sprite atlas bilinearly. Filtering the large artwork
// down to the display density first keeps small type and arcs from breaking
// into jagged pixels. Preserve CSS dimensions, offsets and hit boxes.
export function installMarkerImages(map:LibreMap, factories:ReadonlyMap<string,Factory>, replace=false) {
  const divisor=window.devicePixelRatio>1?3:5
  const scaled=new Map<string,Factory>()
  for(const [id,create] of factories)scaled.set(id,()=>{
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
  installDemandImages(map,scaled,replace,2/divisor)
}
