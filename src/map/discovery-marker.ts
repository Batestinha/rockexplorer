import type { CandidateMarkerPresentation } from "./vocabulary.js";
import { candidateArtwork, placeMarkerImage, type PlaceArtworkKey } from "./place-artwork.js";
import { candidateStatusPresentation } from "./presentation-registry.js";

/** Candidates share one image per presented artwork and review status. */
export function discoveryMarkerImageId(artwork: PlaceArtworkKey, status: CandidateMarkerPresentation["status"]): string {
  return `rockdev-discovery-${artwork}-${status}`;
}
export const candidateMarkerImageId = (candidate: Pick<CandidateMarkerPresentation, "candidateKind" | "status" | "areaType">) =>
  discoveryMarkerImageId(candidateArtwork(candidate), candidate.status);

/** An opportunity's marker: its artwork on an amber diamond and the badge of its review status (the Opportunities
 * "?" while unreviewed; user, 2026-11-13), never a magnifying glass. */
export function discoveryMarkerImage(artwork: PlaceArtworkKey, status: CandidateMarkerPresentation["status"]): ImageData {
  if (status === 'UNREVIEWED') return placeMarkerImage(artwork);
  if (status === 'BUSTED') return placeMarkerImage(artwork, undefined, 'OPEN', true);
  const stage = candidateStatusPresentation[status];
  return placeMarkerImage(artwork, stage ? { color: stage.color, glyph: stage.glyph, ink: "#ffffff" } : undefined);
}
