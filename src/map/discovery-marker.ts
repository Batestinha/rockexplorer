import type { CandidateMarkerPresentation } from "./vocabulary.js";
import { candidateArtwork, placeMarkerImage, type PlaceArtworkKey } from "./place-artwork.js";

/** Candidates share one image per presented artwork and review status. */
export function discoveryMarkerImageId(artwork: PlaceArtworkKey, status: CandidateMarkerPresentation["status"]): string {
  return `rockdev-discovery-${artwork}-${status}`;
}
export const candidateMarkerImageId = (candidate: Pick<CandidateMarkerPresentation, "candidateKind" | "status" | "areaType">) =>
  discoveryMarkerImageId(candidateArtwork(candidate), candidate.status);

/** An opportunity's marker: its artwork with the amber outline, never a badge or a magnifying glass. The status
 * stays in the image id so renderers that cache by id keep working. */
export function discoveryMarkerImage(artwork: PlaceArtworkKey, _status: CandidateMarkerPresentation["status"]): ImageData {
  return placeMarkerImage(artwork);
}
