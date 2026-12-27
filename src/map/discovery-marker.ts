import type { CandidateMarkerPresentation } from "./vocabulary.js";
import { candidateArtwork, placeMarkerImage, type PlaceArtworkKey } from "./place-artwork.js";
import { candidateStatusPresentation } from "./presentation-registry.js";

/** Candidates share one image per presented artwork and review status. */
export function discoveryMarkerImageId(artwork: PlaceArtworkKey, status: CandidateMarkerPresentation["status"]): string {
  return `rockdev-discovery-${artwork}-${status}`;
}
export const candidateMarkerImageId = (candidate: Pick<CandidateMarkerPresentation, "candidateKind" | "status" | "areaType">) =>
  discoveryMarkerImageId(candidateArtwork(candidate), candidate.status);

/** An opportunity's marker: its artwork with an amber outline with a status badge only after review. */
export function discoveryMarkerImage(artwork: PlaceArtworkKey, status: CandidateMarkerPresentation["status"]): ImageData {
  if (status === 'UNREVIEWED') return placeMarkerImage(artwork);
  if (status === 'BUSTED') return placeMarkerImage(artwork, undefined, 'OPEN', true);
  const stage = candidateStatusPresentation[status];
  return placeMarkerImage(artwork, stage ? { color: stage.color, glyph: stage.glyph, ink: "#ffffff" } : undefined);
}
