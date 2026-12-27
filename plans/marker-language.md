# One marker language (user decisions, 2026-11-12)

> See [the current marker system](marker-system.md) for the updated badge positions, artwork and grouping rules. This document records the earlier design.

The user asked for map markers that are legible, with as little dead space as possible (no white plates; outlines
when the artwork does not fill the marker), one consistent visual language, and clear grouping on zoom and tap.
Their decisions:
- Machine suggestions are **Opportunities**. Potential was retired as a place lifecycle on 2026-11-14; current records and new defaults use **In development · early**.
- **Scouted** is removed: a dead concept. No place ever used it (0 Rockdev containers, boulders or stage decisions;
  0 of 5,785 core records). The wire value stays readable for compatibility (AGENTS.md: legacy wire identifiers
  remain compatible), is shown as In development · early, and is offered nowhere.
- Search areas carry **no lifecycle badges**. There is a **boulder search area** (magnifying glass over a boulder)
  and a **cliff search area** (magnifying glass over a cliff).
- Opportunities stop using the magnifying glass, which means a search area. Search areas and opportunities are no
  longer drawn alike.
- Opportunities: the same artwork as the thing suggested, with an **amber outline** (picked over flat silhouettes).
- Group markers **count real places**; opportunities show as an amber chip and never enter the number.
- **Inside an opened sector, boulders never group** ("no clustering").
- Exposed bedrock comes only from OpenStreetMap: LiDAR cannot find bare rock, which bears no morphological
  difference from other terrain. LiDAR does find rock clusters and cliffs. (Rockdev stopped advertising the
  WEATHERED_BEDROCK detector as an Exposed bedrock source.)

## The language
| Channel | Meaning |
|---|---|
| Artwork | What it is: boulder, cliff, gym, rock cluster, rockfall slope, exposed bedrock, parking. |
| Rendering | Full-colour artwork with a white edge and an outline in its type colour (blue for a boulder) = a confirmed place. Amber outline at 75% = an opportunity. Inside a magnifying glass = a search area. Lettered disc = region, area or sector. Numbered disc = a group. |
| Corner badge | The lifecycle stage of a confirmed place: In development early/advanced. Busted belongs to leads only; archived places are hidden. Opportunities carry their amber question-mark badge, including individual area opportunities (user, 2026-11-13). |
| Gear chip | Protection, for cliffs and gyms only. Boulders lost theirs: every boulder is climbed over pads, and the chip hid half the rock. |
| Grey ring, dashed ring and fading | A sketch position, or a very rough one; places only. |
| Size | 44 CSS px for every place marker (it was a 64 px box whose white plate held a 26×16 unit picture); opportunities at 75%. |

After the first live-build check (1.20.1), confirmed places got their type-coloured outline. With only a white edge they disappeared on busy imagery, while the amber opportunities around them stood out.

A marker is centred on its point. The old plate sat about 3 px right and 6 px up of it.
Labels sit below the artwork; they used to print over the chips.

## Discipline rings and protection gear (user, 2026-11-12, second round)
- Groups (collision, gym, province/region and country groups) and region, area and sector markers are ringed by
  how much of each kind of climbing they hold: **bouldering light blue, sport red, trad purple**, and grey where
  roped climbing records no protection.
  - This replaces the family ring (green places, teal gyms) and the gym hold mosaic.
  - A boulder is bouldering. A cliff counts by its protection (MIXED is both). A gym counts towards bouldering, sport or both by its facilities.
  - Cliffs nest in their sector exactly as boulders do. The model only allows a SECTOR parent for a CLIFF, so they count towards their sector, area and region.
  - Counts are of places (boulders, cliffs, gyms), worked out client-side from the places feed (`disciplineMixes`). Map node contracts are unchanged.
  - Shares are quantised to 24 steps; every present discipline keeps at least one.
- The protection gear has no white pill. It is drawn as glyphs outlined in dark over white, in a 21×22 box (was a 17×14 pill).

## Where it lives
- `src/map/place-artwork.ts`: roles, geometry and bitmaps (MapLibre, Google 3D, Cesium).
- `src/PlaceArtworkSymbol.tsx`: the SVG twin for legends and lists, with outlines from an SVG filter.
- `src/map/group-artwork.ts`: group markers.
- `src/map/marker-collapse.ts`: footprints equal the drawn sizes. Family ring colours are slate for search areas and amber for opportunities.
- Search areas get their target from `prospect.target` (`BOULDERS` | `CLIFFS`). Until Rockdev stores it, every
  search area searches for boulders.

## Discovery groups (user, 2026-11-13)
"Make search areas cluster into their own clusters NOT grouped with opportunities. Make them cluster into a neutral
magnifying glass (no boulder or cliff) regardless if they are boulder or cliff search areas, they cluster together.
Opportunities, instead of clustering into yellow circles, should probably somehow incorporate the yellow question mark
lifecycle badge into them, not merely show a count."
- **Search areas group only with search areas.** Boulder and cliff search areas group together. The group is a plain
  magnifying glass (no artwork in its glass) holding the count.
- **Opportunities group only with opportunities.** The group is the count on a white disc ringed in amber, carrying
  the amber "?" Opportunities badge in the corner where a place carries its lifecycle badge. This replaces the yellow
  circles that grew with the count.
- Neither family joins the other or a place group. This replaces decision 2 of plans/marker-collapse-pipeline.md
  ("detector candidates and search areas share groups with confirmed places").
- Both are drawn at the marker size (44 px), with a navy ring when the group holds the selection.
- `discoveryGroupImage` / `discoveryGroupImageId` (group-artwork.ts) draw them for MapLibre, Google 3D and Cesium;
  `DiscoveryGroupSymbol` is the legend twin. Rockdev feeds each family into the core discovery pipeline (1.23.0).

## Grouping
This follows plans/marker-collapse-pipeline.md (sidecar-57 owns the pipeline):
- Zooming splits a group exactly where its members stop overlapping.
- Tapping a group frames its members, or opens one chooser.
- Boulders stay out of the collision pass.

- User, 2026-11-13: every individual opportunity also carries the amber question-mark badge. The 75% artwork keeps its existing outline; its corner badge uses full badge size in both canvas sprites and the SVG legend. Search-area artwork remains badge-free.
