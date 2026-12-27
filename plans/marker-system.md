# Map markers and panel icons

The central artwork identifies the object. Use R, A and S for a region, area and sector, the climbing wall for a gym, and the original simplified silhouettes for a boulder or a cliff. A search uses the lens. A generic lead uses an amber question mark. In panels use the same object artwork and use gear only beside an explicit discipline.

## Leads

Lead artwork is shared between panels, the legend and map sprites through `src/map/lead-artwork.ts`. A cliff lead reuses the confirmed cliff landscape and circular crop with an amber rim. Boulder leads use the amber-edged boulder silhouette. Terrain leads show a rock cluster, falling blocks beside a slope, stepped bedrock or a folded map for an imported or unclassified area. The amber question mark stands for a lead with no specific kind.

Keep leads in a single clustering family, separate from search areas and confirmed places. Resolve the group icon from its visible members after filtering and separating the selected lead. A group of one kind keeps that artwork. Mixed groups use the question mark. The count sits outside at the upper right in either case. A busted lead retains its own shape under the strike. Leads carry no discipline ring or development badge.

## Badge positions

The coordinates in `src/map/marker-badges.ts` are relative to the 40-unit artwork box. Each purpose owns one position. Leave unused positions empty. A new status should reuse its position and put extra detail in the record panel. Keep the centre, all ring segments and the marker's geographic anchor unchanged.

| Position | Meaning | When to show it |
| --- | --- | --- |
| Upper right | Count | Groups only. Expand long counts outwards. Keep the exact count in the group data. |
| Upper left | Record status | Pending upload or attention on a local record, an outdated-record clock on an existing place or parking pin, or a question mark on a lead. |
| Lower left | Development or review | Individual outdoor places at zoom 13 and closer, and on selection. On a reviewed lead this slot holds the review result. A group has no shared stage. |
| Lower right | Explicit discipline | Reserved. On the map the proportional ring already supplies discipline information. |

Every lead has one amber question-mark badge. Place it outside the upper left of each specific silhouette, including busted leads and same-kind groups. For generic leads and mixed groups, the badge itself is the central symbol. The strike on a busted lead or search is a state of the artwork. Unknown discipline data never implies a rock type. Aggregate the recorded mix for group rings.

## Grouping and placement

Resolve the hierarchy and filters first. Keep a selected marker separate. Regions group only with regions, areas with areas, and sectors with sectors. Physical rocks may group across boulders and cliffs. Gyms, search areas and leads each have their own groups. A place group counts immediate markers. A discovery group counts records represented by its members. Access markers stay with the open container.

Use the same bounded neighbour search for each class. Recompute the split with the same rule used to form the group. When no zoom separates the members, open the chooser. A group keeps the common artwork, or a composite of both rock silhouettes for mixed rocks.

Use `PinLayout` for face and badge clearance. Reserve selected places first, then individual places and groups. Discovery reads the committed place offsets and reserves its own selected pins before positioning other discovery labels. Use screen offsets for layout. Keep original coordinates for editing, expansion, and navigation. Exclude transparent sprite padding from taps. If no clear position fits within the search radius, retain the anchor so records remain reachable.
