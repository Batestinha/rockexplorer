import {buildMapNodesV1,isGymGroup,mapNodeSelectionAncestors,type HierarchyPlace,type MapNodeOptionsV1,type MapNodeViewportBoundsV1,type MapHierarchyExpansion} from './hierarchy.js';
import {placeMarkerKey} from './presentation-registry.js';
import {detailedImageId,groupImageId} from './group-artwork.js';
import {disciplineMixes} from './discipline-mix.js';
import {MARKER_IMAGE_CSS_PIXELS,markerDisplaySize} from './place-artwork.js';
import {groupFace} from './marker-collapse.js';
export function hierarchyFeatures<T extends HierarchyPlace&{lifecycle:string}>(places:T[],selectedPlaceId:string|undefined,zoom:number,appearance:(place:T,selected:boolean)=>{priority:number;color:string;iconId:string},selectedNodeKey?:string,viewport?:MapNodeViewportBoundsV1,selectedNodePlaceIds:readonly string[]=[],expansion?:MapHierarchyExpansion,options?:MapNodeOptionsV1):GeoJSON.FeatureCollection {
  const byId = new Map(places.map(place => [place.placeId, place]));
  const highlighted=mapNodeSelectionAncestors([...selectedNodePlaceIds,...(selectedPlaceId?[selectedPlaceId]:[])],places);
  // Containers and groups are ringed by the disciplines they hold (user, 2026-11-12), worked out once per feed.
  const mixes=disciplineMixes(places);
  const iconOf=(place:T)=>{
    const original=appearance(place,highlighted.has(place.placeId)).iconId;
    const container=place.kind==='REGION'||place.kind==='AREA'||place.kind==='SECTOR';
    if(!container&&!original.startsWith('rockdev-marker-'))return original;
    const kind=placeMarkerKey(place);
    const mix=container?mixes.get(place.placeId):place.disciplineMix;
    return kind?detailedImageId(kind,place.lifecycle,zoom,highlighted.has(place.placeId),mix):original;
  };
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
          id: place?.placeId, placeArtwork:place?placeMarkerKey(place):undefined, disciplineMix:place?.disciplineMix, nodeKey:node.key, nodeKind:node.kind,
          count:node.immediateMemberCount, name: place?.name ?? groupName(node),
          kind: place?.kind??(isGymGroup(node)?'CLIMBING_FACILITY':'GROUP'), state: place?.lifecycle,
          priority:place?(place.placeId===selectedPlaceId?1000:0)+(['REGION','AREA','SECTOR'].includes(place.kind)?10:0)+appearance(place,highlighted.has(place.placeId)).priority:0,
          color:place?appearance(place,false).color:"#315c3a",
          // Only the administrative summary moves. The gym's real coordinates never change.
          groupOffset:node.kind==='COUNT_GROUP'&&node.area&&isGymGroup(node)
            ?[0,-40*MARKER_IMAGE_CSS_PIXELS/Math.max(40,markerDisplaySize(zoom))]:[0,0],
          iconId:place?iconOf(place):groupImageId(node,mixes),
          selected:node.key===selectedNodeKey || (place && highlighted.has(place.placeId)) || node.children.some(child=>highlighted.has(child.placeId)),
          dimmed:Boolean(selectedPlaceId&&place&&!highlighted.has(place.placeId)&&!insideSelection(place)),
          sketch:Boolean(place?.sketch),
          veryRough:Boolean(place?.sketch&&place.veryRough),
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
