import {buildMapNodesV1,isGymGroup,mapNodeSelectionAncestors,type HierarchyPlace,type MapNodeOptionsV1,type MapNodeViewportBoundsV1,type MapHierarchyExpansion} from './hierarchy.js';
import {containerImageId,groupImageId} from './group-artwork.js';
import {disciplineMixes} from './discipline-mix.js';
import type {PlaceLifecycle} from './presentation-types.js';
import {groupFace} from './marker-collapse.js';
export function hierarchyFeatures<T extends HierarchyPlace&{lifecycle:string}>(places:T[],selectedPlaceId:string|undefined,zoom:number,appearance:(place:T,selected:boolean)=>{priority:number;color:string;iconId:string},selectedNodeKey?:string,viewport?:MapNodeViewportBoundsV1,selectedNodePlaceIds:readonly string[]=[],expansion?:MapHierarchyExpansion,options?:MapNodeOptionsV1):GeoJSON.FeatureCollection {
  const byId = new Map(places.map(place => [place.placeId, place]));
  const highlighted=mapNodeSelectionAncestors([...selectedNodePlaceIds,...(selectedPlaceId?[selectedPlaceId]:[])],places);
  // Containers and groups are ringed by the disciplines they hold (user, 2026-11-12), worked out once per feed.
  const mixes=disciplineMixes(places);
  const iconOf=(place:T)=>place.kind==='REGION'||place.kind==='AREA'||place.kind==='SECTOR'
    ?containerImageId(place.kind,place.lifecycle as PlaceLifecycle,mixes.get(place.placeId)):appearance(place,false).iconId;
  // With a place selected, markers outside its branch (not its ancestors, not inside it) recede so the drill-down reads as context.
  const insideSelection=(place:T)=>{for(let id:string|null|undefined=place.parentPlaceId,steps=0;id&&steps<16;id=byId.get(id)?.parentPlaceId,steps++)if(id===selectedPlaceId)return true;return false;};
  return {
    type: "FeatureCollection",
    features: buildMapNodesV1(places, zoom,viewport,expansion,options).flatMap((node) => {
      const place = node.kind === "PLACE" ? byId.get(node.placeId) : undefined;
      const named = place??(node.kind==='COUNT_GROUP'&&!node.area&&!isGymGroup(node)?
        byId.get(groupFace(node)?.placeId??''):undefined);
      // Search areas are discovery context the applications draw themselves, except a guide's whereabouts, which the shared map marks.
      if (node.kind === "PLACE" && (!place||place.kind==='SEARCH_AREA'&&!place.sketch)) return [];
      return [{
        type: "Feature" as const, id: node.key,
        geometry: {type:"Point" as const, coordinates:node.point},
        properties: {
          id: place?.placeId, nodeKey:node.key, nodeKind:node.kind,
          count:node.immediateMemberCount, name: place?.name ?? groupName(node),
          kind: place?.kind??(isGymGroup(node)?'CLIMBING_FACILITY':'GROUP'), state: place?.lifecycle,
          priority:place?appearance(place,highlighted.has(place.placeId)).priority:0,
          color:place?appearance(place,false).color:"#315c3a",
          iconId:place?iconOf(place):groupImageId(node,mixes),
          selected:node.key===selectedNodeKey || (place && highlighted.has(place.placeId)) || node.children.some(child=>highlighted.has(child.placeId)),
          dimmed:Boolean(selectedPlaceId&&place&&!highlighted.has(place.placeId)&&!insideSelection(place)),
          certainty:place?.certainty,
          sketch:Boolean(place?.sketch||place?.certainty==='ESTIMATED'),
          veryRough:Boolean(place?.veryRough||place?.certainty==='VERY_UNCERTAIN'),
          obsolete:Boolean(place?.obsolete),
          unverified:Boolean(named?.unverifiedName||named?.nameVerification),
          nameUnverifiedReason:named?.nameVerification?.reason,
          nameUnverifiedNote:named?.nameVerification?.note,
        },
      }];
    }),
  };
}
/** A gyms-only group counts its gyms; a mixed group is named after its face and how many more it holds. */
function groupName(node:Parameters<typeof groupFace>[0]):string{
  if(node.kind==='COUNT_GROUP'&&node.area)return node.area.name;
  if(isGymGroup(node))return `${node.immediateMemberCount} places`;
  const face=groupFace(node);return face?`${face.name} +${node.immediateMemberCount-1}`:`${node.immediateMemberCount} places`;
}
