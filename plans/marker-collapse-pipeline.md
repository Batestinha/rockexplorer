# One marker-collapse pipeline (approved 2026-11-12)

> See [the current marker system](marker-system.md) for the updated badge positions, artwork and grouping rules. This document records the earlier design.

The user asked for "an actual system for marker collapsing instead of each marker having their own parallel
systems". Their screenshots show the problem:
- Green "R" region pins sit on orange numbered clusters.
- Gym mosaics sit on magnifier search-area pins.
- Penha, Estrela and Sintra pile up at world zoom, in Rockdev and in RockDB.

Six mechanisms collapse markers independently today:
1. the core hierarchy pass, `buildMapNodesV1`;
2. gym union-find at 64 px, `collapseGymNodes` / `gymPartitions`;
3. the tap-time overlap chooser at 44 px, `mapPlaceOverlapV1`, plus `overlap-fan.ts` and MapView's "Choose an object";
4. Rockdev's MapLibre `cluster:true` source for opportunities (`map-opportunities.ts`, `opportunity-cluster-images.ts`, the cluster branch of `onUnhandledClick`, and the leaf walk in `maplibre-map-hits.ts`);
5. supercluster copies for Google and Cesium (`google-map-clusters.ts`, `google-cluster-identity.ts`, `cesium-scene-overlays.ts`);
6. `activateGymGroup`'s own tap rule.

Every marker layer uses icon-allow-overlap and icon-ignore-placement, so nothing settles overlaps between them.

## User decisions (both "yes", 2026-11-12)
1. Named natural places (regions, areas, sectors) DO merge with each other when they overlap on screen. This overrides the hierarchy.ts comment "Natural places retain their named hierarchy. Only overlapping gyms collapse." (3dbf9c5), which no user decision was behind.
2. ~~Detector candidates and search areas share groups with confirmed places, in one pass. A ring split by family keeps them visibly apart, and a candidate is never the face of a group that contains a real place.~~ **Replaced by the user on 2026-11-13:** search areas group only with search areas (boulder and cliff searches together, as a plain magnifying glass with a count), and opportunities only with opportunities (a count ringed in amber with the "?" Opportunities badge). Neither joins the other or a place group (plans/marker-language.md, "Discovery groups").

Boulders at detail zoom (decided by the user on 2026-11-12: "inside opened sectors, no clustering"): boulders never group. Overlapping boulders keep the tap chooser.

User decision of 2026-11-12 on group markers: the number counts real places, gyms and search areas. Opportunities show as an amber chip and never enter the number (plans/marker-language.md).

## Design
1. **One input.** `MapMarkerItem` {key `place:`/`candidate:`, point, family PLACE | GYM | SEARCH_AREA | CANDIDATE, parentKey?, priority, footprintPx, groupable}. The core makes items from places; Rockdev contributes candidates and search areas as items and stops clustering them itself.
2. **First pass: by meaning.** The hierarchy, unchanged.
3. **Second pass: one collision pass** over every node the first pass leaves, all families together, each with its pixel footprint. It generalizes `gymPartitions`:
   - union-find on a grid, independent of feed order and safe across the date line;
   - keys from the sorted member keys;
   - `nextExpansionZoom` is the first zoom at which the group splits, up to 22.
   - One table says which families may group together. Parkings and access never group: they belong to an open container and hide instead.
4. **One group marker:** a count plus a ring split by family (green places, teal gyms, orange candidates). A gyms-only group keeps the hold mosaic. The label is the top member's name or "N places".
5. **One tap rule:** if the members split at a reachable zoom, frame their bounds (cameraForBounds, as opening a container does). Otherwise open one chooser that lists members by family. This replaces the gym ease, the overlap panel, the fan, the opportunity cluster leaves and the Google/Cesium cluster clicks.
6. **Renderers only draw.** MapLibre gets a plain GeoJSON source (no cluster:true), and Google and Cesium consume the same nodes. Then delete supercluster, google-map-clusters.ts, google-cluster-identity.ts, opportunity-cluster-images.ts, collapseGymNodes and mapPlaceOverlapV1. Keep the MapNodeV1 output shape, and add `family` to each child.

## Order: build alongside, compare live, switch, delete
1. **Core pipeline + tests:** stable keys, split zoom, date line, mixed families. Gyms fold in with no visible change, then named containers merge (decision 1).
2. **Rockdev:** candidates and search areas become items, and the three cluster copies go. Each family groups only with itself (2026-11-13). Until then Rockdev clusters them in two separate indexes, drawn with the core's discovery group markers.
3. **Both apps:** the group tap replaces the overlap chooser and the fan.
4. **RockDB:** a version bump.

## Progress
- 2026-11-12: plan written (sidecar-57, after the handoff from sidecar-35).
- 2026-11-12: step 1 core.
  - `src/map/marker-collapse.ts`: families, footprints, the collision pass, composition and face. It replaces collapseGymNodes/gymPartitions.
  - `group-artwork.ts`: a count with a family ring; gyms keep their mosaic.
  - Every COUNT_GROUP draws on one layer, and one tap rule covers every group (`activateGymGroup` accepts any group).
  - Regions, areas and sectors merge with each other and with gyms. Boulders don't group yet (open point).
  - Next: Rockdev's Google and Cesium renderers draw any group via `groupImageFactory`; candidates and search areas become items (step 2).

## Step 5: administrative collapse at far zooms (user decision, 2026-11-12)
The user: "at far enough zooms have everything collapse into norte, algarve, centro, península de setubal, grande lisboa, alentejo, oeste e vale do tejo. and even further, into portugal". Then: "this should be general, portugal was just the example".

**Levels.** Two administrative levels sit above the named hierarchy: a country, then its first statistical region.
- In Europe the region is NUTS 2. For Portugal (2024) that is exactly the list above, plus Açores and Madeira.
- Elsewhere it is the first-level division (state, province).
- Sources:
  - Eurostat GISCO NUTS 2024, levels 0 and 2. Attribution: "© EuroGeographics for the administrative boundaries".
  - Natural Earth admin-0/admin-1, public domain, for countries outside NUTS.
- Both are pinned by checksum, like every other geography dataset.

**One stored copy.**
- The geography service stores the areas: id, level, country code, names, simplified outline, label point, bounds.
- It answers point lookups, as the LNEG geology lookup does.
- Each place's country and region are worked out from its position. They are stored on the place, or derived from the same stored areas, never per app. Rockdev and RockDB therefore group identically.

**First pass (meaning).**
- Country and region become containers above the top-level places.
- Every family nests under them, gyms included. Today gyms never nest, so this changes for administrative containers only.
- An administrative container opens by fit, per area, never at a fixed zoom: a country opens into its regions, and a region into its places, once the area spans enough of the viewport. Luxembourg and Brazil both behave.
- The collision pass still runs on what the first pass leaves. Overlapping regions at a far zoom merge as any other group does.

**Marker and tap.**
- The marker is a count group named after the area ("Grande Lisboa · 14"), with the family ring, drawn at the area's label point.
- A tap frames the area's bounds.
- An area holding nothing draws nothing.

**Order.**
- (a) Dataset import and qualification in the geography service, plus a lookup endpoint.
- (b) The places' areas, delivered with the places in both apps.
- (c) Core containers and opening by fit, with tests (Portugal, a small country, a large country, a place on a border, offline).
- (d) Rockdev and RockDB releases, checked with the machine-path probe at country, region and local zooms.
- 2026-11-12 ~20:40: step 1 LIVE in Rockdev e69e9ed5 and RockDB 2c5b3f7b (Rockexplorer 1.17.0).
  - Machine-path probe at z5.5, 7, 9 and 12: no page or map errors, and no two named places drawn within 44 px.
  - Groups seen: "Serra de Sintra +5", "Vouzela +2", "Sesimbra +3".
  - Step 5 added after the user's decision.


## Discovery pipeline, 2026-11-13 (1.23.0)
The user approved option A: country and region groups have three separate markers at the same label point: search areas 38 CSS pixels to the left, places in the centre, opportunities 38 pixels to the right. Every family uses the union of populated administrative assignments and the same opening thresholds. Search areas and opportunities never join each other or place groups. Open-sector boulders keep their existing no-clustering rule.

`administrativeOpening` owns the shared decision; `discoveryNodes` applies it and the existing collision partitioner to discovery items. Weighted server cells are groups, even when a cell holds only one opportunity. Their next zoom requests finer data; coincident individual records use the chooser when no reachable zoom separates them.

Rockdev's three renderers now draw these nodes. MapLibre's sources are plain GeoJSON, and the Google/Cesium Supercluster indexes and asynchronous leaf walks are removed. Google uses anchored HTML markers only for the small set of administrative side slots; ordinary markers retain its optimized bitmap renderer. Group taps use the core expansion zoom, or the chooser when the expansion is null.

The API negotiates `summaryContract=1` on its existing authorized candidate-map route. A compact full-population index supplies country/region totals and fine cells at wide/dense views; bounded views hydrate at most 800 selected object identities. There is no 5,000-record sample in this path. The index shares map visibility SQL, refreshes identities on demand, and refines evidence in bounded chunks. Provisional evidence totals visibly use `~` until refinement completes. Historical scanner inspection retains its revision-pinned reader. Administrative identities use the same pinned dataset as places; cell centroids are not located afresh.

## Container fit boundary, 2026-11-13 (1.24.0)

The user changed opening and closing for **every container**, including named areas and sectors: a click goes to the first zoom step where the entire container no longer fits on the map screen; closing goes to the adjacent step where it fits again. The shared `container-zoom` policy uses quarter-zoom steps, Mercator bounds, the available viewport dimensions and bearing. The declared footprint governs a named container; administrative containers use their existing geographic opening bounds. A point with no extent retains a bounded fallback. Camera clicks and automatic opening use the same fit boundary, including when a selected container is zoomed out.

This replaces the fixed named-container thresholds and the 300-pixel administrative opening/band in live renderers. The old thresholds remain only for callers without a viewport or containers without a geographic extent. Separate marker families, exact country totals and collision-group splitting remain part of the existing pipeline.

Containers too small to cross the fit boundary within the renderer’s zoom range open at maximum zoom; closing still reverses one step. This keeps tiny containers reachable.
