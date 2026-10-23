import type {Map as LibreMap} from 'maplibre-gl';
type Factory=()=>ImageData;
type Registry={factories:Map<string,Factory>;used:Set<string>};
const registries=new WeakMap<LibreMap,Registry>();

/** Register recipes cheaply; rasterize only images requested by visible tiles.
 * Styles may discard their images, so a subsequent missing event recreates them.
 * Artwork decoding refreshes only sprites this map has actually used. */
export function installDemandImages(map:LibreMap,factories:ReadonlyMap<string,Factory>,replace=false):void {
  let registry=registries.get(map);
  if(!registry){
    registry={factories:new Map(),used:new Set()};registries.set(map,registry);
    const current=registry;
    const missing=({id}:{id:string})=>{
      const create=current.factories.get(id);if(!create||map.hasImage(id))return;
      current.used.add(id);map.addImage(id,create(),{pixelRatio:2});
    };
    const remove=()=>{map.off('styleimagemissing',missing);map.off('remove',remove);registries.delete(map);};
    map.on('styleimagemissing',missing);map.on('remove',remove);
  }
  for(const [id,create] of factories)registry.factories.set(id,create);
  if(replace)for(const id of registry.used){
    const create=factories.get(id);if(create&&map.hasImage(id))map.updateImage(id,create());
  }
}
