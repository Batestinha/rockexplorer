import {legendMetadata} from './legend-layer.js';
import {markerStops} from './marker-sizes.js';
import {OBSOLETE_BADGE_IMAGE,obsoleteBadgeImage,obsoletePresentation} from './obsolete-presentation.js';
import type {Map as MapLibreMap,ExpressionSpecification} from 'maplibre-gl';
import {ADMINISTRATIVE_ATTRIBUTION} from './administrative-areas.js';
import {MARKER_SIZE,MARKER_IMAGE_CSS_PIXELS,VERY_ROUGH_RING_IMAGE,loadPlaceArtwork,placeArtworkLoaded,placeArtworkPresentation,sketchPresentation,veryRoughPresentation,veryRoughRingImage} from './place-artwork.js';
import {MAP_BOULDER_LABEL_MINIMUM_ZOOM} from './hierarchy.js';
import {mapMarkerKinds,lifecyclePresentation,mapMarkerImageId,markerImage} from './presentation-registry.js';
import {MAP_FONT} from './map-annotations.js';
import {installMarkerImages} from './demand-images.js';
import {groupImageFactory} from './group-artwork.js';
import {GYM_GROUP_MARKER_LAYER} from './gym-group-interaction.js';
/**
 * Zoom-scaled marker size: the region size at the region zoom, the detail size from the detail zoom,
 * selected markers 20% larger. Companion circles pass their radius as a fraction of the marker size.
 */
export function markerScale(selected: number, other = selected): ExpressionSpecification {
  const { selectedScale } = MARKER_SIZE;
  const at = (size: number) => ["case", ["get", "selected"], size * selectedScale * selected, size * other];
  return ["interpolate", ["linear"], ["zoom"], ...markerStops.flatMap(([z,s])=>[z,at(s)])] as unknown as ExpressionSpecification;
}
export const groupIconSize = ["interpolate",["linear"],["zoom"],13,40/MARKER_IMAGE_CSS_PIXELS,15,44/MARKER_IMAGE_CSS_PIXELS] as ExpressionSpecification;
export const markerIconSize = markerScale(1 / MARKER_IMAGE_CSS_PIXELS);
/** Radius of the selection ring, as a fraction of the (selected) marker size. */
export const SELECTION_RING_SCALE = 0.62;

const artworkPending=new WeakSet<MapLibreMap>();
const groupIcons=new WeakMap<MapLibreMap,Set<string>>();
export const OBSOLETE_BADGE_LAYER='rockdev-place-obsolete-badge';
export function installPlaceImages(instance:MapLibreMap,replace=false){
  const factories=new Map<string,()=>ImageData>();
  for(const kind of mapMarkerKinds)for(const lifecycle of Object.keys(lifecyclePresentation) as Array<keyof typeof lifecyclePresentation>){
    const id=mapMarkerImageId(kind,lifecycle);
    factories.set(id,()=>markerImage(kind,lifecycle));
  }
  // Busted is a discovery outcome, deliberately absent from the climbing-place lifecycle legend.
  // Register search sprites explicitly so enabling busted areas never leaves labels without their icons.
  for(const [kind,presentation] of Object.entries(placeArtworkPresentation))if(presentation.role==='SEARCH'){
    const key=kind as keyof typeof placeArtworkPresentation;
    factories.set(mapMarkerImageId(key,'BUSTED'),()=>markerImage(key,'BUSTED'));
  }
  factories.set(VERY_ROUGH_RING_IMAGE,veryRoughRingImage);
  factories.set(OBSOLETE_BADGE_IMAGE,obsoleteBadgeImage);
  for(const id of groupIcons.get(instance)??[]){const factory=groupImageFactory(id);if(factory)factories.set(id,factory);}
  installMarkerImages(instance,factories,replace);
  if(!placeArtworkLoaded()&&!artworkPending.has(instance)){
    artworkPending.add(instance);
    void loadPlaceArtwork().then(()=>{if(instance.getStyle())installPlaceImages(instance,true);},()=>undefined).finally(()=>artworkPending.delete(instance));
  }
}
/** `unverifiedLabel`: the suffix of a label whose name is an unverified reading ("<name> · Unverified", translated by MapView). */
export function installPlaceLayers(instance:MapLibreMap,data:GeoJSON.FeatureCollection,unverifiedLabel='Unverified'){
  const icons=groupIcons.get(instance)??new Set<string>();
  // Group and container sprites are made on demand from their id (face, count and discipline ring).
  for(const feature of data.features){const id=feature.properties?.iconId;if(typeof id==='string'&&groupImageFactory(id))icons.add(id);}
  groupIcons.set(instance,icons);
  installPlaceImages(instance);
  if(instance.getLayer('rockdev-places'))return;
  // Far-zoom groups are countries and regions from EuroGeographics (NUTS) and Natural Earth boundaries.
  if(!instance.getSource('rockdev-places'))instance.addSource('rockdev-places',{type:'geojson',data,attribution:ADMINISTRATIVE_ATTRIBUTION});
  instance.addLayer({
    id:GYM_GROUP_MARKER_LAYER,metadata:legendMetadata('marker'),type:'symbol',source:'rockdev-places',
    filter:['==',['get','nodeKind'],'COUNT_GROUP'],
    layout:{'icon-image':['get','iconId'],'icon-size':groupIconSize,'icon-offset':['get','groupOffset'],'icon-allow-overlap':true,'icon-ignore-placement':true,'icon-rotation-alignment':'viewport'},
  });
  // No plate under markers: the artwork is the marker. A selected place gets a dark ring around it instead,
  // outside the sketch ring and inside the very-rough one.
  instance.addLayer({
    id: "rockdev-place-halo", type: "circle", source: "rockdev-places",
    filter: ["all", ["==", ["get", "nodeKind"], "PLACE"], ["==", ["get", "selected"], true]],
    paint: {
      "circle-radius": markerScale(SELECTION_RING_SCALE),
      "circle-color": "#102a43", "circle-opacity": 0.12,
      "circle-stroke-color": "#102a43", "circle-stroke-width": 2, "circle-stroke-opacity": 0.85,
    },
  });
  instance.addLayer({
    id: "rockdev-places",metadata:legendMetadata('marker'), type: "symbol", source: "rockdev-places",
    filter: ["==", ["get", "nodeKind"], "PLACE"],
    layout: {
      "icon-image": ["get", "iconId"], "icon-size": markerIconSize, "icon-offset": ["coalesce", ["get","groupOffset"], ["literal",[0,0]]],
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
      "icon-rotation-alignment": "viewport",
      "symbol-sort-key": ["get", "priority"],
    },
    // A very rough sketch point is faded further than a sketch point, and less again when it is out of the selection.
    paint: { "icon-opacity": ["*", ["case", ["boolean", ["get", "obsolete"], false], obsoletePresentation.markerOpacity, 1],
      ["case", ["boolean", ["get", "veryRough"], false],
      ["case", ["boolean", ["get", "dimmed"], false], veryRoughPresentation.markerOpacity * 0.6, veryRoughPresentation.markerOpacity],
      ["boolean", ["get", "dimmed"], false], 0.45, ["boolean", ["get", "sketch"], false], 0.7, 1]] },
  });
  // An obsolete record (awaiting an update from its producer) wears a grey clock badge on its upper left.
  instance.addLayer({
    id: OBSOLETE_BADGE_LAYER,metadata:legendMetadata('obsolete-place'), type: "symbol", source: "rockdev-places",
    filter: ["all", ["==", ["get", "nodeKind"], "PLACE"], ["==", ["get", "obsolete"], true]],
    layout: { "icon-image": OBSOLETE_BADGE_IMAGE, "icon-size": markerIconSize, "icon-offset": ["coalesce", ["get","groupOffset"], ["literal",[0,0]]], "icon-allow-overlap": true,
      "icon-ignore-placement": true, "icon-rotation-alignment": "viewport" },
    paint: { "icon-opacity": ["case", ["boolean", ["get", "dimmed"], false], 0.5, 1] },
  });
  // A sketch-placed marker wears a grey ring just outside its icon: it is drawn where the guide's
  // sketch puts it, not where it was found. The ring sits behind the badge layer; the halo under it
  // is hidden by the icon, so a stroke there would never show.
  instance.addLayer({
    id: "rockdev-place-sketch-ring",metadata:legendMetadata('sketch'), type: "circle", source: "rockdev-places",
    filter: ["all", ["==", ["get", "nodeKind"], "PLACE"], ["==", ["get", "sketch"], true]],
    paint: {
      "circle-radius": markerScale(sketchPresentation.ringScale),
      "circle-opacity": 0,
      "circle-stroke-color": sketchPresentation.ring,
      "circle-stroke-width": sketchPresentation.ringWidth,
      "circle-stroke-opacity": ["case", ["boolean", ["get", "dimmed"], false], 0.45, 0.95],
    },
  },"rockdev-places");
  // A very rough sketch point (isVeryRough) also wears a dashed ring beyond the grey one: drawn inside its sector,
  // more than VERY_ROUGH_METRES from where it may be. MapLibre circles cannot dash, so the ring is an icon.
  instance.addLayer({
    id: "rockdev-place-very-rough-ring",metadata:legendMetadata('rough'), type: "symbol", source: "rockdev-places",
    filter: ["all", ["==", ["get", "nodeKind"], "PLACE"], ["==", ["get", "veryRough"], true]],
    layout: { "icon-image": VERY_ROUGH_RING_IMAGE, "icon-size": markerIconSize, "icon-allow-overlap": true,
      "icon-ignore-placement": true, "icon-rotation-alignment": "viewport" },
    paint: { "icon-opacity": ["case", ["boolean", ["get", "dimmed"], false], 0.45, 0.95] },
  },"rockdev-places");
  // Container names (as the 3D renderers already show), placed under the marker and dropped where they would collide.
  const labels={type:"symbol" as const,source:"rockdev-places",
    layout: {
      "text-field": ["case", ["boolean", ["get", "unverified"], false], ["concat", ["get", "name"], " · ", unverifiedLabel], ["get", "name"]],
      "text-font": [MAP_FONT], "text-size": ["case", ["get", "selected"], 13, 12],
      // Below the artwork: discs reach 17 px under the point at 44 px, glyphs less.
      "text-anchor": "top" as const, "text-offset": ["case",["get","veryRough"],["literal",[0,3.55]],["get","selected"],["literal",[0,3.55]],["literal",[0,3.05]]], "text-max-width": 10, "text-padding": 2,
      "symbol-sort-key": ["-", 0, ["get", "priority"]],
    },
    paint: { "text-color": "#102a43", "text-halo-color": "#ffffff", "text-halo-width": 1.5,
      "text-opacity": ["case", ["boolean", ["get", "dimmed"], false], 0.5, 1] },
  } as const;
  instance.addLayer({...labels,id:"rockdev-place-labels",
    filter: ["all", ["!", ["boolean", ["get","shifted"],false]], ["==", ["get", "nodeKind"], "PLACE"], ["in", ["get", "kind"], ["literal", ["REGION", "AREA", "SECTOR", "SEARCH_AREA"]]]]} as never);
  instance.addLayer({...labels,id:"rockdev-boulder-labels",minzoom:MAP_BOULDER_LABEL_MINIMUM_ZOOM,
    filter: ["all", ["!", ["boolean", ["get","shifted"],false]], ["==", ["get", "nodeKind"], "PLACE"], ["in", ["get","kind"], ["literal", ["BOULDER","CLIFF","CLIMBING_FACILITY"]]]]} as never);
}
