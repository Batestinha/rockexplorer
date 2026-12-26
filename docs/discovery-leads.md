# Climbing places and discovery leads

A **climbing place** is a physical climbing destination: a boulder, cliff or climbing gym (`ClimbingPlaceKindSchema`). Regions, areas and sectors organise places. Problems, routes and pitches are climbs. Search areas and opportunities are discovery leads, not climbing places.

Climbing places use early development, advanced development and archival. New records start in early development. Potential is retired: migration 021 moves only current records in that stage to early development with an audit entry, preserving source evidence and immutable history. Retained snapshots decode the retired stage for display; it is not a selectable stage. This migration does not create observations or training evidence. Busted does not apply to them. Archival/deletion retains history and provenance, removes the place from the map, and has no map visibility toggle. Archived records may be inspected through the list. Existing Busted climbing-place projections are migrated to Archived without deleting their retained evidence.

An **area opportunity** predicts an area worth searching: rockfall receiving area, exposed bedrock, rock cluster or another imported terrain area. These target boulders. A **direct opportunity** predicts one object: a boulder candidate targets a boulder; a cliff candidate targets a cliff. Scope and target are shared model rules, independent of the producer pipeline or marker artwork.

A search area states its target: boulders or cliffs. Creation/import of a corresponding physical place inside its retained polygon consumes the search area successfully. Creation/import of a boulder inside an area opportunity consumes that opportunity successfully. Holes and the exact retained boundary matter; being nearby, overlapping a viewport, creating a gym/container/climb, or editing an existing place does not count. An area lead never asserts that every candidate or point in its polygon is a climbing object.

A direct boulder opportunity converts to a boulder; a direct cliff opportunity converts to a cliff. Conversion is explicit and idempotent. Creation of a nearby place does not assign identity to a direct opportunity.

Both containment and conversion record **successful consumption**. The consumed lead disappears, leaving its resulting places on the map. There is no visibility toggle for successfully consumed leads. Each resulting place retains immutable discovery provenance: the lead identity, scope, target, outcome, consumption time, source owner, candidate and source-snapshot hash where applicable. The original lead and source evidence remain in history.

Busting either kind of opportunity or a search area records **negative consumption**, without creating a Busted climbing place. Negative leads are hidden by default. The legend offers two separate toggles: Show busted search areas and Show busted opportunities. When shown, busted leads keep their original boulder/cliff search or opportunity artwork with a white-edged red diagonal strike. The same crossed-out artwork appears in the legend and details. These toggles never expose archived climbing places or successfully consumed leads.

Rockexplorer resolves search areas atomically in the common write path for Rockdev creation and Rockingest sealed deliveries. Rockdev owns opportunity evidence and consumption receipts. Its owner-replica consumer resolves area opportunities, durably queues successful lineage, and sends only append-only discovery provenance through the narrowly scoped authenticated maintenance endpoint. This capability cannot alter place geometry, lifecycle, source approvals or human corrections. Replays do not add revisions or duplicate lineage.

Consumption is a discovery outcome. It does not by itself turn scanner predictions into independent training truth. Existing source, field-observation, uncertainty and learning-partition checks continue to govern training examples.

## Progressive exploration (2.17.0)

The first-find rule above is the previous behaviour and stays in force while `CLIMBING_PROGRESSIVE_SEARCH_AREAS` is off.
With it on, a search area supports many discoveries:

- Creating or importing a boulder or cliff of the area's target inside its retained polygon **records a discovery**
  (`searchArea.exploration.discoveries`), gives the place the same lineage as before, and **leaves the area open**.
- **Searched ground is recorded explicitly**: a drawn patch or the whole area, each with who recorded it, when it was
  searched and at which revision of the area. The searched share is the union of the patches clipped to the boundary as
  it stands now, so overlapping patches count once and a hole of the boundary never counts
  (`searchedCoverage` in `src/climbing/search-area-exploration.ts`). With no patch recorded the share is unknown, not
  zero: a find never says how much ground was looked at.
- **Completing and busting are explicit.** Completing keeps the discoveries, the searched ground and the history and
  stops further finds from being recorded until someone reopens the area, which starts its next exploration
  (`exploration.revision`). Busting records the negative outcome on the area, keeps the same details, makes no busted
  climbing place and is final.
- An area that only a first find had closed is **reopened once** by the owner at start-up. The original closure is kept
  word for word under `exploration.reopened`, its places become the area's first discoveries, and searched ground
  stays unknown.

Data coverage and detector processing coverage are separate measures that belong to the geographical datasets and to
RockDev's detectors; a search area's record holds only human searched ground and confirmed discoveries.

