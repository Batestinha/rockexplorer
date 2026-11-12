import { MARKER_IMAGE_PIXELS, MARKER_IMAGE_SCALE, candidateArtwork, drawStageBadge, parkingMarkerImage, placeArtwork, placeArtworkKeys, placeArtworkPresentation, placeMarkerImage, type PlaceArtworkKey } from "./place-artwork.js";
import type {
  CandidateMarkerPresentation,
  PlaceKind,
  PlaceLifecycle,
  TrailAccessClass,
  TrailClass,
} from "./vocabulary.js";

export const lifecyclePresentation: Record<PlaceLifecycle, {
  label: string; color: string; glyph: string;
}> = {
  POTENTIAL_UNVISITED: { label: "Potential · Human", color: "#1677ff", glyph: "?" },
  SCOUTED: { label: "Scouted", color: "#08979c", glyph: "✓" },
  ARCHIVED: { label: "Archived", color: "#595959", glyph: "−" },
  BUSTED: { label: "Busted", color: "#737373", glyph: "×" },
  DEVELOPMENT_STARTED: { label: "In development · early", color: "#d46b08", glyph: "◆" },
  DEVELOPMENT_ADVANCED: { label: "In development · advanced", color: "#237804", glyph: "★" },
};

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

// Every direct candidate is presented as a boulder, whichever pipeline or
// earlier scanner proposed it. Search areas are presented by their type.
export const candidatePresentation = {
  POTENTIAL_CLIFF: {label:"Potential cliff",observedLabel:"Cliff",color:placeArtworkPresentation.CLIFF.ring,group:"CLIFF"},
  CLIMBING_FEATURE: { label: "Boulder", observedLabel: "Boulder", color: placeArtworkPresentation.BOULDER.ring, group: "DIRECT" },
  BOULDER: { label: "Boulder", observedLabel: "Boulder", color: placeArtworkPresentation.BOULDER.ring, group: "DIRECT" },
  LOW_CLIFF: { label: "Boulder", observedLabel: "Boulder", color: placeArtworkPresentation.BOULDER.ring, group: "DIRECT" },
  SCOUTING_AREA: { label: "Search area", observedLabel: "Search area", color: placeArtworkPresentation.COMPLEX_CLUSTER.ring, group: "LOCATION" },
  CLIFF_TO_APRON: { label: "Rockfall receiving area", observedLabel: "Rockfall receiving area", color: placeArtworkPresentation.ROCKFALL_RECEIVING.ring, group: "LOCATION" },
} as const;

/** Label and colour of the artwork a candidate is drawn with. */
export function candidateDisplay(candidate: Pick<CandidateMarkerPresentation, "candidateKind" | "areaType">) {
  const artwork = candidateArtwork(candidate), presentation = placeArtworkPresentation[artwork];
  return { artwork, label: presentation.label, color: presentation.ring };
}

export const candidateGroupPresentation = {
  CLIFF: {label:"Cliff candidates",description:"Observed cliff geometry. Rock quality, protection and access require field review.",artworks:["MACHINE_CLIFF"]},
  DIRECT: {
    label: "Boulder candidates",
    description: "A possible boulder or climbing feature, proposed by the scanner or by an imported cave or map record. Height, faces and landings still need review.",
    artworks: ["MACHINE_BOULDER"],
  },
  LOCATION: {
    label: "Search-area candidates",
    description: "Terrain where boulders are likely: rock clusters, rockfall receiving slopes or exposed bedrock. Individual boulders still need field review.",
    artworks: ["COMPLEX_CLUSTER", "ROCKFALL_RECEIVING", "EXPOSED_BEDROCK"],
  },
} as const satisfies Record<string, { label: string; description: string; artworks: readonly PlaceArtworkKey[] }>;

export const candidateStatusPresentation = {
  UNREVIEWED: { label: "Potential · Machine", color: "#faad14", glyph: "?" },
  ...lifecyclePresentation,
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

/** Saved places draw containers as lettered circles and physical places and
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

export function markerImage(kind: MapMarkerKey, lifecycle: PlaceLifecycle): ImageData {
  if (kind === "PARKING") return parkingMarkerImage();
  const presentation = lifecyclePresentation[lifecycle];
  const badge = { color: presentation.color, glyph: presentation.glyph, ink: "#ffffff" };
  if (kind !== "REGION" && kind !== "AREA" && kind !== "SECTOR" && kind !== "PLACE") return placeMarkerImage(kind, badge);
  const size = MARKER_IMAGE_PIXELS;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("browser cannot create Rockdev marker images");
  context.scale(MARKER_IMAGE_SCALE, MARKER_IMAGE_SCALE);
  context.clearRect(0, 0, size, size);
  context.beginPath();
  context.arc(19, 19, 15, 0, Math.PI * 2);
  context.fillStyle = "#315c3a";
  context.fill();
  context.strokeStyle = "#ffffff";
  context.lineWidth = 2;
  context.stroke();
  context.fillStyle = "#ffffff";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = "bold 13px sans-serif";
  context.fillText(placeKindPresentation[kind].badge, 19, 19);
  drawStageBadge(context, badge);
  const image = context.getImageData(0, 0, size, size);
  // Always return a distinct buffer; MapLibre may retain and mutate its view.
  return new ImageData(new Uint8ClampedArray(image.data), size, size);
}

export const mapOverlayPresentation = {
  selectedHalo: { label: "Selected item", color: "#102a43" },
  cluster: { label: "Cluster", color: candidateStatusPresentation.UNREVIEWED.color },
  navigation: { label: "Approach path", color: "#1677ff" },
  draft: { label: "Draft marker", color: "#d4380d" },
  profile: { label: "Elevation profile", color: "#d4380d" },
  offlineBounds: { label: "Offline bounds", color: "#389e0d" },
} as const;
