# Approach exposure from SAC grades and technical passages — owner/core plan

sidecar-a2, 2026-11-20, for e7's review. Nothing is built yet. Ingestion quality owns the guide reading and 032a79 the
display; this covers the owner and core.

## The user's decisions (~17:10Z, relayed by e7)

1. "no terrain exposure, keep it sac derived". Exposure goes back to SAC-derived, as Rockdev's old
   `approachExposureStars` did. The 2.4.4 DTM exposure (slope beside the walk) is dropped. Steepness (DTM grade stars),
   distance and Tobler time stay.
2. Technical passages raise exposure: an otherwise safe walk with a rappel, a via ferrata or a climbing passage is more
   exposed.
3. Tide stays in its existing characteristic and is not modelled again.

## What exists today (facts, with files)

- **2.4.4 exposure:** `approachExposure()` in `src/climbing/approach-metrics.ts` reads DTM slope within 5 m of the walk
  (`terrain.besideSlopes`). More than 20 m of walk beside ≥45° ground is HIGH; ≥30° is MODERATE; coverage below 80% is
  UNKNOWN. `approachSafetyStars()` maps LOW/MODERATE/HIGH to 3/2/1★. `TOBLER_EXPOSURE_PENALTY` is LOW and UNKNOWN ×1,
  MODERATE ×1.15, HIGH ×1.5.
- **Strict schema:** `ApproachMetricsSchema` is strict, with `schemaVersion: 1` and
  `exposure {rating, highMetres, moderateMetres, sampledFraction}`. Every reader that parses records (both apps, offline
  vaults, Rockingest's assembler bundle on core 2.0.0) refuses a changed shape.
- **Rockdev's old rule** (`rockdev/packages/contracts/src/approach-metrics.ts`):
  - `approachGradeSummary()` walks the sections. FOLLOW steps read the bound network edge's `sac_scale`. FREE sections
    read `path` tags. Missing or mismatched edges count as ungraded.
  - `approachExposureStars()`: strolling/T1 is 3★, T2–T3 2★, T4–T6 1★. That is exactly the user's mapping.
  - Its caller (`apps/rockdev-web/src/approach-preference.ts`) also said "ungraded ground cannot imply low exposure":
    LOW only when nothing is ungraded, otherwise MODERATE.
- **The network carries the tags.** `scripts/export-national-highways.py` keeps these as edge tags: `sac_scale`,
  `via_ferrata_scale`, `ferrata`, `assisted_trail`, `safety_rope`, `ladder`, `rungs`, `stemples`, `handrail` and
  `trail_visibility`. FOLLOW sections bind `{releaseId, manifestSha256}` and name edge ids with fractions.
- **Gap: via ferrata ways are not in the walking network.** `pedestrianDirection()` (`src/climbing/approach-network.ts`)
  admits only path, footway, steps, track, road kinds and so on. A walk over a via ferrata cannot be a FOLLOW section today.
- **Valhalla:** the owner's TRACE comparisons (`network.traceComparison`) call `/trace_attributes` with pedestrian
  `max_hiking_difficulty: 6` and get `edge.way_id` per matched point (`services/geography-api/src/navigation-service.ts`).
  The other call, `network.compareTrace`, caps difficulty at 1 and would miss T2+ ways; the owner never uses it, and
  grading must not either.
- **Live census (11-20, read-only):**
  - 119 active approaches. 23 carry `approachMetrics`, with DTM exposure 7 HIGH, 13 MODERATE and 3 LOW; 96 are text-only
    or unmeasured.
  - 52 active walk segments:
    - 30 have FOLLOW sections (80 sections);
    - 43 have FREE sections (98 sections), of which only 2 carry a SAC grade in `path`;
    - 37 are Rockingest imports with Valhalla TRACE comparisons.
  - Ingestion quality counts 7 delivered approaches that mention a rappel, 2 a fixed rope and 3 a downclimb.

## Design

### A. SAC grade of a stored walk

The walk is graded on the presented walk, after terminals, at the same 10 m samples as the elevation profile. Each
sample takes the first answer in this order:

1. **FOLLOW step:** the bound edge's `sac_scale`, read from that network release's shard. If the release is not
   retrievable or its edge is missing, the sample falls through to rule 3, never to "graded".
2. **FREE section with path metadata** (Rockdev-authored trails): `path.attributes.sacScale`, else `path.attributes.tags.sac_scale`.
3. **Map-matched:** for imported FREE sections and connectors, the owner asks the pinned Valhalla graph for
   `/trace_attributes` on the walk.
   - It uses the existing TRACE call shape and `max_hiking_difficulty: 6`, in chunks of 512 points, with `edge.way_id`.
   - A sample counts only if it matched within 10 m, with no route discontinuity.
   - Its grade is that way's `sac_scale` in the pinned approach network shards. The shards also carry the passage tags
     Valhalla does not expose.
4. **Otherwise ungraded:** guide-drawn, unmatched, `ESTIMATED_CONNECTOR`, or an edge with no tag.

The result is a distribution in metres per grade, `gradedFraction`, and `highest` (the hardest known grade).

**Rating** (`SAC_V1`):

| Hardest known grade | Rating |
|---|---|
| T4–T6 (alpine_hiking, demanding_alpine_hiking, difficult_alpine_hiking) | HIGH |
| T2–T3 (mountain_hiking, demanding_mountain_hiking) | MODERATE |
| strolling or T1 (hiking), with gradedFraction ≥ 0.8 | LOW |
| strolling or T1 with less of the walk graded | UNKNOWN (see Q1) |
| nothing graded | UNKNOWN, never guessed |

A known hard section is a fact even when the rest is ungraded, so HIGH and MODERATE need no coverage. LOW claims the whole
walk is easy, so it needs the same 80% coverage bar the DTM rule used.

**Basis:** `{method: 'SAC_PASSAGES_V1', walkSha256, graphSha256, networkReleaseId}`. A new Valhalla graph or network release
re-grades the walk, as a new DEM release re-measures it today.

### B. Technical passages

**Model.** This is a new optional record field on an APPROACH: `approachPassages`, at most 32 per approach:

```
{ passageId: uuid,
  kind: 'RAPPEL'|'VIA_FERRATA'|'CLIMB'|'DOWNCLIMB'|'SCRAMBLE'|'LADDER'|'RUNGS'|'CHAINS'|'FIXED_ROPE'|'ASSISTED',
  position: { point: [lon,lat] | null,                         // where on the walk (top of a rappel)
              bottom?: [lon,lat],                               // a rappel's or climb's other end, when known
              at: 'START'|'END'|'ALONG'|'UNKNOWN',              // what the guide says when it gives no point
              precision: 'PRECISE'|'APPROXIMATE'|'SKETCH'|'UNKNOWN' },
  verticalMetres?: number|null, lengthMetres?: number|null,
  grade?: string|null,                                          // as printed: "IV", "4a", "K3", ≤40 chars
  gear: { ropeMetres?: number|null, harness?: boolean|null, anchors?: 'FIXED'|'NATURAL'|'NONE'|'UNKNOWN', items?: string[] },
  committing: boolean|null,                                     // no retreat once done (pull-down rappel)
  direction: 'DOWN'|'UP'|'BOTH'|null,                           // as walked in; DOWN is UP on the way out
  note?: string, evidenceIds: string[],
  origin: 'SOURCE'|'OSM'|'PERSON' }
```

**Rating per passage** (confirmed by e7, Q2):

| Passage | Rating |
|---|---|
| RAPPEL, VIA_FERRATA, CLIMB, DOWNCLIMB | HIGH |
| SCRAMBLE (a long unroped scramble) | HIGH |
| LADDER, RUNGS, CHAINS, FIXED_ROPE (a handline), ASSISTED | at least MODERATE |

`handrail` (stairs) is not a passage.

**Exposure = the worse of the SAC rating and the passages rating.** With UNKNOWN SAC, a known passage still decides: a
rappel alone makes the walk HIGH, and a ladder alone makes it MODERATE. Safety stars and the Tobler penalty follow
exposure, unchanged.

**Where passages come from**, in the existing precedence (person > source > derived):

1. **SOURCE.** Rockingest delivers them on the APPROACH record (source-contribution.v2, additive), bound to evidence. New
   delivery refusals, reasons only:
   - `approach_passage_evidence_required`: evidence must be inside the delivery;
   - `approach_passage_off_walk`: a positioned passage must lie within 25 m of the walk.
2. **OSM (owner-derived).** Samples matched to a way tagged `ladder`, `rungs`, `stemples`, `safety_rope`, `assisted_trail`,
   `highway=via_ferrata` or `via_ferrata_scale` become derived passages. Any traversed via ferrata edge is a derived
   VIA_FERRATA passage, rated HIGH and shown (Q5). Each is positioned at the matched stretch and
   carries the way id, so a guide passage at the same spot (within 25 m, same kind) is not counted twice.
3. **PERSON.** A Rockdev editor correction adds, edits or removes passages; it uses the existing correction path.

### C. A rappel is a vertical step, not a walking line

- **Geometry.** The walk line stays planar and continuous. A rappel is its `point` (the top), with `verticalMetres` and,
  when known, its `bottom`. In plan view the stretch between them is the passage, drawn as a marker plus a short dashed
  "vertical" symbol (032a79). It is never treated as walking.
- **Metrics.** Steepness and Tobler skip the samples inside each vertical passage span (RAPPEL, CLIMB, DOWNCLIMB, SCRAMBLE,
  LADDER, RUNGS). The span runs from top to bottom, or ±max(10 m, verticalMetres) around a lone point.
  - Without this, the DTM drop at a sea-cliff rappel makes the steepness 1★ and the Tobler time absurd.
  - Time adds a passage allowance instead: RAPPEL 10 min plus 1 min per 10 m; CLIMB, DOWNCLIMB and SCRAMBLE 5 min plus
    1 min per 5 m; ladders and rungs at Tobler (confirmed, Q3).
  - Basis records `passageSeconds` separately.
- **Border terminal.**
  - The terminal pass never cuts a walk inside a passage span. If the outline border falls inside it, the end moves to
    the passage's far end (its bottom).
  - Passages beyond the presented end still count and keep their marker: a rappel into a sea-level sector is how the
    routes are reached.
  - `approach-border-audit` gains `passage_orphaned`: a positioned passage more than 25 m from the walk after a terminal
    change.

### D. Schema and readers (readers first)

- **`ApproachMetricsSchema` v2.**
  - `schemaVersion: 2`.
  - `exposure: {rating, sac: {highest, gradedFraction, distribution[{scale, metres}]}, passages: {rating, kinds[]}}`.
  - `toblerSeconds` (walking time) plus `passageSeconds`.
  - basis `SAC_PASSAGES_V1`.
  - The v1 fields `highMetres`, `moderateMetres` and `slopeMethod` are dropped from the exposure object.
  - Readers parse v1 or v2.
- **`approachPassages`:** a new optional record field.
- **Who must accept both before the owner emits either:** RockDB (relay and catalog), Rockdev (replica, editor, offline
  vaults), and Rockingest's assembler bundle, which parses owner snapshots strictly. That is the same lesson as
  GUIDE_SKETCH (2.6.7).
- **Versions:** core 2.8.0 for readers, after 032a79's 2.7.0. The owner then emits behind a new flag,
  `CLIMBING_APPROACH_EXPOSURE_V2`, default off, applied in the API and the operator before anything resolves. That is the
  sketch-parkings pattern, including the compose passthrough in both blocks.
- **Off:** the 2.4.4 v1 computation stays exactly as it is.

### E. Preferred approach: one change needed (Q4)

- **Today's rule:** if any candidate's exposure is known, only known candidates are compared and the rest rank after.
  Under DTM nearly every walk had a known exposure, so this rarely mattered.
- **Under SAC it would bite.** Guide-drawn walks will often be UNKNOWN, so a walk known to be HIGH (matched T4, or a
  rappel) would beat an UNKNOWN walk that is likely safer. Knowing more would make an approach preferred.
- **Proposal:** compare all timed candidates. An UNKNOWN exposure costs ×1.15 (as MODERATE) in the ranking only; it is
  never shown as MODERATE. That matches Rockdev's old "ungraded ground cannot imply low exposure".
- **Unchanged:** the ×1.5 and ×1.15 weights for known ratings, ties, the person > source > single > computed order, and
  "no time for anyone, nothing preferred". The basis `COMPUTED_EXPOSURE_UNKNOWN` stays for the all-UNKNOWN case.

### F. Migration with a preview

- `approach-derivations preview --exposure-v2` (the operator, read-only, proven by the usual counters: change sequence,
  watermarks, mutations, evidence receipts, records md5) prints one row per approach:
  - approach, sector, walk or text-only;
  - DTM exposure (v1) → SAC rating, highest grade, gradedFraction → passages (kinds, origin) → new exposure;
  - safety stars before → after;
  - Tobler before → after (passage spans excluded, allowance added);
  - and per sector, the preferred approach before → after, with its basis.
- It also sums how many exposures go UP, DOWN, to UNKNOWN and FROM UNKNOWN. From the census I expect most of today's 20
  DTM-HIGH/MODERATE walks to become UNKNOWN or LOW (coastal paths are mostly untagged or T1–T2), and the 7 rappel walks
  to become HIGH once ingestion quality delivers their passages.
- `apply` recomputes every approach: the method change invalidates reuse. It writes only changed values and runs again on
  the normal triggers.
- **Rollback:** flag off, then `apply` writes v1 again. Both computations stay in the owner until v2 has been live a week.

### G. Order

1. **Core 2.8.0 (readers):** schemas for metrics v2 and `approachPassages`, presentation helpers (badges and markers
   data for 032a79), and the delivery rules. No emission.
2. **032a79:** both apps vendor 2.8.0; the display ships (badges, passage markers, vertical symbol).
3. **e7:** the Rockingest bundle moves to core 2.8.0 or later, with its parity proof.
4. **Owner release:** SAC grading, OSM passages, metrics v2, the preference change and the terminal rule, all dark
   behind `CLIMBING_APPROACH_EXPOSURE_V2`. Then the preview, which e7 approves. Then the flip and `apply`.
5. **Ingestion quality:** delivers guide passages (the 7 rappels, 2 fixed ropes, 3 downclimbs first) once the relay and
   the owner accept them. Passages delivered before the flip are stored and shown; they only rate once the flag is on.
6. **Browser gate (e7):** a rappel walk and a T3 path in both apps, desktop and phone.

### H. Tests

- **Grading:**
  - a FOLLOW walk on T1 is LOW;
  - a FOLLOW walk with a T4 stretch is HIGH;
  - a guide-drawn walk is UNKNOWN;
  - 60% T1 plus guide-drawn is UNKNOWN;
  - a Valhalla-matched imported walk is graded from shard tags;
  - a missing release edge falls through to matching, never to LOW.
- **Passages:**
  - a rappel on a T1 walk is HIGH;
  - a ladder on an UNKNOWN walk is MODERATE;
  - a guide rappel at the same spot as an OSM `safety_rope` way counts once (worse kind kept);
  - a person's removal stands.
- **Metrics:**
  - the rappel span is excluded from steepness and Tobler;
  - the allowance is added.
- **Terminal:**
  - a border inside a rappel span moves the end to the bottom;
  - the passage beyond the end still rates;
  - the audit catches an orphaned passage.
- **Preference:** a known HIGH walk no longer beats an UNKNOWN one by default.
- **Flag and release:**
  - flag off gives byte-identical v1 output;
  - the preview writes nothing;
  - readers parse v1 and v2.

## Rulings (e7, 2026-11-20, as sensible defaults; the user can override)

- **Q1:** UNKNOWN below 80% graded, as proposed. e7 flags to the user that this is stricter than Rockdev's old rule.
- **Q2:** passage ratings confirmed. A long unroped scramble is its own kind, SCRAMBLE, rated HIGH: the same exposure as
  CLIMB, different gear.
- **Q3:** the allowances are confirmed, and SCRAMBLE takes CLIMB's allowance.
- **Q4:** rank every timed candidate; UNKNOWN costs ×1.15 in the ranking only, never shown as MODERATE.
- **Q5:** split.
  - `highway=via_ferrata` joins the walking network for FOLLOWING a source-stated walk.
  - Any traversed via ferrata edge becomes a derived VIA_FERRATA passage (HIGH, visible).
  - Those edges are EXCLUDED from owner-computed walks (`approachNotStated`): the owner never invents a via ferrata
    approach.
- **Q6:** drop the DTM beside-slope reads and the v1 code a week after v2 is live.
- **Order** as in G. Ingestion quality reads passages from the guides once the field is in core.

## Open questions (as asked)

- **Q1:** a walk graded strolling/T1 on less than 80% of its length. Options: UNKNOWN (proposed, "never guessed"),
  MODERATE (Rockdev's old caution), or LOW (hardest known only).
- **Q2:** confirm the passage ratings: RAPPEL, VIA_FERRATA, CLIMB and DOWNCLIMB are HIGH; LADDER, RUNGS, CHAINS,
  FIXED_ROPE and ASSISTED are at least MODERATE. Should a long scramble (UIAA I–II without a rope) be its own kind, or is
  it CLIMB?
- **Q3:** the passage time allowances, and excluding vertical spans from steepness.
- **Q4:** UNKNOWN costs as MODERATE in the ranking (proposed), instead of known candidates being compared first.
- **Q5:** add `highway=via_ferrata` to the walking network, so such walks can be FOLLOW sections and graded? This affects
  Rockdev's authoring network (032a79/e7). Without it, via ferratas come only from guides and the OSM passage scan.
- **Q6:** dropping DTM exposure also drops the `besideSlopes` reads, roughly halving terrain reads per walk. I propose
  removing them in the same owner release, after v2 has been live a week, together with the v1 code.
