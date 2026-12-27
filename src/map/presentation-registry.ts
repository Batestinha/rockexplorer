import {badgedInitial,hierarchyArt} from './pictograms.js';
import type {MarkerDetail} from './marker-sizes.js';
import {rockFace} from './rock-art.js';
import {paintMix} from './mix-ring.js';
import { mixTotal, type Discipline } from "./discipline-mix.js";
import { MARKER_IMAGE_PIXELS, MARKER_IMAGE_SCALE, OPPORTUNITY_BADGE, candidateArtwork, drawStageBadge, markerGeometry, parkingMarkerImage, placeArtwork, placeArtworkKeys, placeArtworkPresentation, placeMarkerImage, type PlaceArtworkKey } from "./place-artwork.js";
import type {
  CandidateMarkerPresentation,
  PlaceKind,
  PlaceLifecycle,
  TrailAccessClass,
  TrailClass,
} from "./vocabulary.js";

type StagePresentation = { label: string; color: string; glyph: string };
/** The lifecycle badge of a confirmed place. Search areas and opportunities never carry one (user, 2026-11-12). */
const presentedStages = {
  ARCHIVED: { label: "Archived", color: "#595959", glyph: "−" },
  DEVELOPMENT_STARTED: { label: "Early", color: "#5278A7", glyph: "⋯" },
  DEVELOPMENT_ADVANCED: { label: "Advanced", color: "#44D62C", glyph: "✓" },
} satisfies Record<Exclude<PlaceLifecycle, "SCOUTED"|"BUSTED">, StagePresentation>;
/** Every stage a place can carry. Scouted is retired (user, 2026-11-12): a legacy record still reads, as Early,
 * but the key is not enumerable, so no legend, filter or list ever offers it. */
export const lifecyclePresentation: Readonly<Record<PlaceLifecycle, StagePresentation>> =
  Object.defineProperties({ ...presentedStages }, {SCOUTED:{ value: presentedStages.DEVELOPMENT_STARTED, enumerable: false },BUSTED:{value:{label:"Busted",color:"#737373",glyph:"×"},enumerable:false}}) as Record<PlaceLifecycle, StagePresentation>;

export const placeKindPresentation: Record<PlaceKind, { label: string; badge: string }> = {
  REGION: { label: "Region", badge: "R" },
  AREA: { label: "Area", badge: "A" },
  SECTOR: { label: "Sector", badge: "S" },
  BOULDER: { label: "Boulder", badge: "B" },
  CLIMBING_FACILITY: {label:'Climbing Gym',badge:'G'},
  CLIFF: { label: "Cliff", badge: "C" },
  SEARCH_AREA: { label: "Search area", badge: "⌕" },
  PLACE: { label: "Place", badge: "P" },
};

// Every direct candidate is presented as a boulder opportunity, whichever pipeline or
// earlier scanner proposed it. Terrain opportunities are presented by their type.
export const candidatePresentation = {
  POTENTIAL_CLIFF: {label:"Cliff",observedLabel:"Cliff",color:placeArtworkPresentation.CLIFF.ring,group:"CLIFF"},
  CLIMBING_FEATURE: { label: "Boulder", observedLabel: "Boulder", color: placeArtworkPresentation.BOULDER.ring, group: "DIRECT" },
  BOULDER: { label: "Boulder", observedLabel: "Boulder", color: placeArtworkPresentation.BOULDER.ring, group: "DIRECT" },
  SCOUTING_AREA: { label: "Rock cluster", observedLabel: "Rock cluster", color: placeArtworkPresentation.COMPLEX_CLUSTER.ring, group: "LOCATION" },
  CLIFF_TO_APRON: { label: "Rockfall receiving area", observedLabel: "Rockfall receiving area", color: placeArtworkPresentation.ROCKFALL_RECEIVING.ring, group: "LOCATION" },
} as const;

/** Label and colour of the artwork a candidate is drawn with. */
export function candidateDisplay(candidate: Pick<CandidateMarkerPresentation, "candidateKind" | "areaType">) {
  const artwork = candidateArtwork(candidate), presentation = placeArtworkPresentation[artwork];
  return { artwork, label: presentation.label, color: presentation.ring };
}

/** Opportunity groups: `label` names the group (legend, filters), `item` one opportunity of it (a panel title, a choice; 2.8.6). */
export const candidateGroupPresentation = {
  CLIFF: {label:"Cliff opportunities",item:"Cliff opportunity",description:"Observed cliff geometry. Rock quality, protection and access require field review.",artworks:["MACHINE_CLIFF"]},
  DIRECT: {
    label: "Boulder opportunities",
    item: "Boulder opportunity",
    description: "A possible boulder or climbing feature, proposed by the scanner or by an imported cave or map record. Height, faces and landings still need review.",
    artworks: ["MACHINE_BOULDER"],
  },
  LOCATION: {
    label: "Terrain opportunities",
    item: "Terrain opportunity",
    description: "Terrain where boulders are likely: rock clusters, rockfall receiving slopes or exposed bedrock. Individual boulders still need field review, or a search area.",
    artworks: ["COMPLEX_CLUSTER", "ROCKFALL_RECEIVING", "EXPOSED_BEDROCK"],
  },
} as const satisfies Record<string, { label: string; item: string; description: string; artworks: readonly PlaceArtworkKey[] }>;

/** Unreviewed candidates are Opportunities: a family of their own, drawn on an amber diamond and the "?" badge. */
export const candidateStatusPresentation = {
  UNREVIEWED: { label: "Opportunities", color: OPPORTUNITY_BADGE.color, glyph: OPPORTUNITY_BADGE.glyph },
  ...lifecyclePresentation,
  BUSTED:{label:"Busted opportunity",color:"#737373",glyph:"×"},
} as const;

export const candidateClusterColors = ["#ffc53d", candidateStatusPresentation.UNREVIEWED.color, "#d48806"] as const;
export const candidateClusterColor = (count: number) => candidateClusterColors[count < 25 ? 0 : count < 100 ? 1 : 2];

export const trailPresentation: Record<TrailClass, {
  label: string; color: string; dash: readonly number[];
}> = {
  PATH: { label: "Path", color: "#f4cf3a", dash: [1, 0] },
  FOOTWAY: { label: "Footway", color: "#f2b632", dash: [1, 1] },
  TRACK: { label: "Track", color: "#ef8b18", dash: [3, 2] },
  BRIDLEWAY: { label: "Bridleway", color: "#d8a83c", dash: [4, 1] },
  STEPS: { label: "Steps", color: "#ffffff", dash: [1, 1] },
  UNPAVED_ROAD: { label: "Unpaved road", color: "#9c6838", dash: [6, 2] },
};

export const restrictedAccess = new Set<TrailAccessClass>(["PRIVATE", "PROHIBITED"]);
export const RESTRICTED_TRAIL_CASING = "#9d1c1c";

/** Saved places draw containers as pictograms and physical places and
 * search areas with their artwork. PARKING is the parking pin, the same artwork
 * the legend shows; it carries no lifecycle badge. */
export type MapMarkerKey = "REGION" | "AREA" | "SECTOR" | "PLACE" | "PARKING" | PlaceArtworkKey;
export const mapMarkerKinds = ["REGION", "AREA", "SECTOR", "PLACE", "PARKING", ...placeArtworkKeys] as const satisfies readonly MapMarkerKey[];

/** The marker a saved place is drawn with. */
export function placeMarkerKey(place: { kind: PlaceKind; prospect?: Parameters<typeof placeArtwork>[0]["prospect"]; sketch?: boolean | undefined; protectionStyle?: unknown; facility?: Parameters<typeof placeArtwork>[0]['facility'] }): MapMarkerKey {
  return place.kind === "REGION" || place.kind === "AREA" || place.kind === "SECTOR" || place.kind === "PLACE" ? place.kind : placeArtwork(place)!;
}

export function mapMarkerImageId(kind: MapMarkerKey, lifecycle: PlaceLifecycle): string {
  return `rockdev-marker-${kind}-${lifecycle}`;
}

/** A container's pictogram, centred on its point, inside the ring of its discipline mix. */
export type ContainerKind = "REGION" | "AREA" | "SECTOR" | "PLACE";
export function markerImage(kind: MapMarkerKey, lifecycle: PlaceLifecycle, detail:MarkerDetail='full', ringedFace=false): ImageData {
  if (kind === "PARKING") return parkingMarkerImage();
  const presentation = lifecyclePresentation[lifecycle] ?? lifecyclePresentation.DEVELOPMENT_STARTED;
  const badge = { color: presentation.color, glyph: presentation.glyph, ink: "#ffffff" };
  if (kind !== "REGION" && kind !== "AREA" && kind !== "SECTOR" && kind !== "PLACE")
    return placeArtworkPresentation[kind].role === "SEARCH" ? placeMarkerImage(kind, undefined, lifecycle === "BUSTED" ? "SEARCHED" : "OPEN") : placeMarkerImage(kind, badge, 'OPEN', false, detail, ringedFace);
  return containerMarkerImage(kind, lifecycle, undefined, detail);
}
/**
 * A region, area or sector: its symbol, its lifecycle badge, and around it the ring of what it holds by
 * discipline (user, 2026-11-12: bouldering light blue, sport red, trad purple). With no steps the rim is plain white.
 */
export function containerMarkerImage(kind: ContainerKind, lifecycle: PlaceLifecycle, steps?: Readonly<Record<Discipline, number>>, detail:MarkerDetail='full'): ImageData {
  const presentation = lifecyclePresentation[lifecycle] ?? lifecyclePresentation.DEVELOPMENT_STARTED;
  const badge = { color: presentation.color, glyph: presentation.glyph, ink: "#ffffff" };
  const size = MARKER_IMAGE_PIXELS, { cx, cy } = markerGeometry.centre;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("browser cannot create Rockdev marker images");
  context.scale(MARKER_IMAGE_SCALE, MARKER_IMAGE_SCALE);
  const art=hierarchyArt[kind];
  context.save();
  context.beginPath();
  context.arc(cx,cy,rockFace.radius,0,Math.PI*2);
  context.fillStyle=art.background;
  context.fill();
  context.strokeStyle='white';
  context.lineWidth=2;
  context.stroke();
  context.clip();
  if(detail!=='identity'&&kind!=='PLACE'){
    const {offsetX,offsetY,scale}=badgedInitial;
    context.translate(offsetX,offsetY);
    context.scale(scale,scale);
  }
  for(const [color,path] of art.layers){
    context.fillStyle=color;
    context.fill(new Path2D(path),'evenodd');
  }
  context.restore();
  if(detail!=='identity'){
    if(kind!=='PLACE'){
      const {cx,cy,r}=containerBadge;
      context.beginPath();
      context.arc(cx,cy,r+badgedInitial.badgeClearance,0,Math.PI*2);
      context.fillStyle=art.background;
      context.fill();
    }
    drawStageBadge(context,badge,containerBadge);
  }
  if(steps&&mixTotal(steps))paintMix(context,steps);
  const image = context.getImageData(0, 0, size, size);
  // Always return a distinct buffer; MapLibre may retain and mutate its view.
  return new ImageData(new Uint8ClampedArray(image.data), size, size);
}
/** The lifecycle badge on a container's disc: at its rim, lower right. */
export const containerBadge=rockFace.stage;

export const mapOverlayPresentation = {
  selectedHalo: { label: "Selected item", color: "#102a43" },
  cluster: { label: "Cluster", color: candidateStatusPresentation.UNREVIEWED.color },
  navigation: { label: "Approach path", color: "#1677ff" },
  draft: { label: "Draft marker", color: "#d4380d" },
  profile: { label: "Elevation profile", color: "#d4380d" },
  offlineBounds: { label: "Offline bounds", color: "#389e0d" },
} as const;
