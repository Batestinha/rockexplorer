import {compactCount,parseDiscoveryGroupImageId,parsePlaceGroupId,parsePlaceImageId} from './group-artwork.js';
import {isLeadArtwork} from './lead-artwork.js';
import {badgeBleed,countFrame} from './marker-badges.js';
import {markerRegistry,type MapMarkerKey} from './presentation-registry.js';
import type {DisciplineMix} from './discipline-mix.js';
import type {PlaceLifecycle} from './vocabulary.js';
import {OBSOLETE_BADGE_IMAGE} from './obsolete-presentation.js';
import {VERY_ROUGH_RING_IMAGE} from './place-artwork.js';

export type VectorMarker={
  face:MapMarkerKey|'ROCKS'|'SEARCH_GROUP';
  steps?:DisciplineMix;
  stage?:PlaceLifecycle;
  count?:string;
  busted?:boolean;
};

/** Read the same keys that the native symbol layers use, including older group IDs. */
export function vectorMarker(id:string):VectorMarker|undefined{
  const place=parsePlaceImageId(id);
  if(place){
    const {kind,steps,detail,stage}=place;
    const showStage=detail!=='identity'&&markerRegistry[kind].role==='PLACE'&&kind!=='CLIMBING_FACILITY'&&!kind.startsWith('GYM_');
    return {face:kind,steps,busted:stage==='BUSTED',...showStage?{stage}:{}};
  }
  const group=parsePlaceGroupId(id);
  if(group)return group.places?{face:group.face,steps:group.steps,count:compactCount(group.places)}:
    {face:'LEAD',count:compactCount(group.opportunities)};
  const discovery=parseDiscoveryGroupImageId(id);
  if(discovery)return {face:discovery.family==='SEARCH_AREA'?'SEARCH_GROUP':discovery.artwork??'LEAD',count:discovery.label};
  const lead=/^rockdev-discovery-([A-Z_]+)-(BUSTED|UNREVIEWED)$/.exec(id);
  if(lead&&isLeadArtwork(lead[1]!))return {face:lead[1]!,busted:lead[2]==='BUSTED'};
}

/** Transparent placement boxes only. MapLibre keeps native label collision, query and click geometry.
 * One unit here is one unit of the shared 40-unit artwork, including symmetric badge margins. */
export function vectorTarget(id:string):[number,number]|undefined{
  if(id===OBSOLETE_BADGE_IMAGE||id===VERY_ROUGH_RING_IMAGE)return [80,80];
  const marker=vectorMarker(id);
  if(!marker)return;
  if(marker.count)return countFrame(marker.count);
  const side=marker.stage||isLeadArtwork(marker.face)&&marker.face!=='LEAD'?40+2*badgeBleed:40;
  return [side,side];
}
