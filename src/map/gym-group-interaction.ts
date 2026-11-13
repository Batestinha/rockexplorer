import type {Map as LibreMap,PointLike} from 'maplibre-gl';
import {buildMapNodesV1,isCountGroup,type HierarchyPlace,type MapHierarchyExpansion,type MapNodeOptionsV1,type MapNodeV1} from './hierarchy.js';
export const GYM_GROUP_MARKER_LAYER='rockexplorer-gym-groups';
/** Resolve against current filters; never reopen retired members from painted tiles. */
export function activateGymGroup(map:LibreMap,point:PointLike,places:readonly HierarchyPlace[],choose:(node:MapNodeV1)=>void,expansion?:MapHierarchyExpansion,options?:MapNodeOptionsV1):boolean {
  if(!map.getLayer(GYM_GROUP_MARKER_LAYER))return false;
  const key=map.queryRenderedFeatures(point,{layers:[GYM_GROUP_MARKER_LAYER]})[0]?.properties?.nodeKey;
  if(typeof key!=='string')return false;
  const b=map.getBounds(),node=buildMapNodesV1(places,map.getZoom(),{west:b.getWest(),south:b.getSouth(),east:b.getEast(),north:b.getNorth()},expansion,options).find(node=>node.key===key);
  if(!node||!isCountGroup(node))return true;
  if(node.nextExpansionZoom!==null)map.easeTo({center:node.point,zoom:node.nextExpansionZoom,duration:350});
  else choose(node);
  return true;
}
