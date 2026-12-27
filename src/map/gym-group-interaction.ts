import {hitsPin} from './marker-layout.js';
import type {Map as LibreMap,PointLike} from 'maplibre-gl';
import {buildMapNodesV1,isCountGroup,type HierarchyPlace,type MapHierarchyExpansion,type MapNodeOptionsV1,type MapNodeV1} from './hierarchy.js';
import {exploreMapNode,mapHierarchyViewport} from './selection-camera.js';
export const GYM_GROUP_MARKER_LAYER='rockexplorer-gym-groups';
/** Resolve against current filters; never reopen retired members from painted tiles. */
export function activateGymGroup(map:LibreMap,point:PointLike,places:readonly HierarchyPlace[],choose:(node:MapNodeV1)=>void,expansion?:MapHierarchyExpansion,options?:MapNodeOptionsV1,bottomInset?:number):boolean {
  if(!map.getLayer(GYM_GROUP_MARKER_LAYER))return false;
  const key=map.queryRenderedFeatures(point,{layers:[GYM_GROUP_MARKER_LAYER]}).find(f=>hitsPin(map,point,f))?.properties?.nodeKey;
  if(typeof key!=='string')return false;
  const node=buildMapNodesV1(places,map.getZoom(),mapHierarchyViewport(map,places,bottomInset),expansion,options).find(node=>node.key===key);
  if(!node||!isCountGroup(node))return true;
  const next=node.nextExpansionZoom;
  if(next===null||next<=map.getZoom()||next>(map.getMaxZoom?.()??22))choose(node);
  else if(node.kind==='COUNT_GROUP'&&node.area)exploreMapNode(map,node,bottomInset===undefined?{}:{bottomInset});
  else map.easeTo({center:node.point,zoom:next,duration:350});
  return true;
}
