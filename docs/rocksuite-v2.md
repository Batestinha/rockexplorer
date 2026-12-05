# RockSuite v2 authoritative contract

RockExplorer owns canonical climbing records, identity, source resolution, voting
policy, grouping, published topo rendering and shared presentation. Rockingest
assembles verified source contributions with the same immutable package. RockDev
submits factual edits and drawing work. RockDB owns personal logbooks and submits
eligible votes; it does not override owner-issued records in its presentation.

The accepted design for this implementation is:

- Problems and routes describe climbing; boulders and cliffs describe physical
  rocks. A cliff may hold either kind of climb, and a boulder holds problems only.
  User rule 2026-11-20 (Boulder Azul, Ponta Atlântica): "only bouldering problems
  get a physical boulder. trad and sport always are on cliffs". It replaces, for
  routes, the earlier "either rock may hold either kind of climb". A problem on a
  cliff (at its base) stays allowed. Pitches are counted separately.
- Every published climb has a sector, area and region. Reuse suitable containers
  first, then create missing levels. Unlocated containers and unknown rocks are
  explicit; generated grouping never invents observations or source boundaries.
- Human factual edits override source claims. The newest dated publication wins
  each stated source field. Missing newer fields do not erase older assertions;
  equal or unknown dates retain the prior baseline and expose a conflict.
- Five distinct consenting people with completed ascents establish consensus per
  rating field. Grade is the median, including the interval between unequal
  middle grades. Quality is the mean on 0–3. Repeats add no weight. Recalculate
  immediately; below quorum is provisional after consensus, and zero is absent.
  Once established, grade editing never reopens. RockDev may edit only a
  RockDev-created starting grade before consensus; it cannot edit quality.
- Rebuild existing active ratings from permitted source/creation evidence and
  eligible votes. Preserve old manual ratings and control actions as history;
  never convert them to votes. Preserve private logbook consent.
- Complete climbs only (user decision 2026-11-18, delivery rules 5): a climb is
  delivered once all of its Rockingest work is finished. A genuine source gap
  is allowed only with its independently verified omission. Pending or failed
  work and placeholder ("rock unknown") ownership are producer blockers, never a
  delivered state. Inventories and completed imports remain distinct measures.
- Original topo images remain visible provisionally. A verified processed image
  becomes primary atomically with its climb bindings and legend; the original
  remains beneath a collapsed disclosure. Every expected annotation needs actual
  verified ink and label coverage. Number active lines 1–N by starting x on each
  revision. Preserve source labels as evidence and permanent climb identities.
- One canonical renderer supplies identical image bytes to both apps. Contributor
  colours are allowed; line and label treatment are shared. Current climb facts
  come from the owner, not frozen rendered metadata. Deduplicate identical image
  views while retaining originals, source aliases and distinct viewpoints.
- The same records use the same 2D map, topo and detail presentation. Application
  controls are explicit extensions. RockDev retains its 3D specialist tools with
  the same record/symbol semantics. Individual climbs never render geographically,
  even when selected; navigation may target their real rock or container.
- Matching requires corroborated evidence and an audit trail, preserves human
  edits, aliases and votes, and is reversible. Uncertain matches stay visible as
  possible duplicates. Names, grades or proximity alone cannot merge identities.

New boundaries are `RecordViewV2`, `SourceContributionV2`, `EditorCommandV2`,
`CommunityVoteEventV1` and `TopoPublicationV2`. Application adapters provide
authorization, transport, caching and actions, not local climbing interpretations.
Historical decoding remains available without retaining old active writers.

Implementation and runtime activation are separate. Changes require shared unit
fixtures, owner and adapter integration tests, isolated migration tests, browser
parity and coordinated release checks. Preserve IDs, history, immutable media,
rollback evidence and post-cutover edits. The adaptive model-learning rewrite is
outside this change.

## Parking, walking approaches and original maps

A source-identified parking place can serve several sectors. Preserve printed or field coordinates and the explanation of where to park. A pin inferred from the start of an explicitly associated trace or a nearby publicly accessible road carries its basis and the public label “Estimated parking”.

Keep the complete source directions, original georeferenced trace, source edition and observation. An approach starts at its associated parking and ends at the first sector entry. Rockingest compares stretches with the pinned pedestrian Valhalla graph and the shared Trails network. A unique corresponding path within 10 metres may replace a stretch. Competing forks, parallel paths and unsupported matches preserve guide geometry. A physical trail can be traversed in either direction or between interior points. Each use binds its section and revision. A later field edit goes through RockDev Trails, then the owner republishes the revision to both apps.

A drawn unmapped stretch is a guidebook-sourced Trails section. Text with two established endpoints can supply one estimated connector. With one endpoint the directions remain textual. Both maps draw estimated connectors dashed. Walking directions present each contiguous gap as one estimated leg and resume at its end. The distance basis records when the geometry includes an estimate.

Original maps are direct assignments to a region, area or sector. Preserve every distinct drawing in reading order and each original page. Facing drawings remain separate. A joined figure requires recorded geographic continuity for each adjacent pair, native relative scale and access to all constituent original pages. Media staging preserves the last complete accepted set until the replacement is complete. Sealed contributions can be uploaded in independently verified pages and become visible in one owner transaction. The published topo image and overlay have their own exact-byte evidence requirements.

## Delivery rules 5 (package 2.1.0)

User decisions of 2026-11-18 replace the pending-processing rules of version 4.

**Complete climbs only.** The owner refuses a new upsert with HTTP 422
`{"error":"climb_rules_refused","reason":"<rule>"}`. The reasons are stable:
`climb_preparation_rules_required` (not rules 5), `climb_processing_not_allowed`
(any `climb.processing`, even empty), `climb_physical_rock_required` (ownership
must be ROCK, on a boulder or cliff of the climb's sector),
`climb_missing_element_unverified` (a missing name, photograph, line or location
without a verified omission), `climb_container_ancestry_required`,
`climb_whereabouts_required`, `container_preparation_required`,
`approach_classification_required` and `approach_trace_comparison_required`; the
earlier container, map, access and topo codes are unchanged. Producers treat this
refusal as superseded work and assemble again.

From owner 2.6.3 (user rule 2026-11-20), every accepted delivery, rules 5 or 6, is also refused with
`climb_rock_kind_mismatch` when its climb is a ROUTE or PITCH on a BOULDER. This is a new reason only: no schema or
rules-version change, so readers are unaffected. A misread rock is corrected as the same identity with a new revision
(BOULDER → CLIFF), with all of its climbs assembled against that revision, never as a new identity plus a withdrawal.

From core 2.8.7, a container's `container.boundary` and its record's `spatial.footprint` are one assertion. A claim stating
geometry (a GUIDEBOOK block with its footprint) owns both; an UNKNOWN block asserts no geometry and never displaces an
outline another contributor states. A container block always states `boundary`: in a delivered claim GUIDEBOOK exactly when
the claim carries its own footprint, UNKNOWN when it does not (no foreign outline copied in). A record may omit the whole
block only when it is generated.

From owner 2.8.4 (e7 2026-11-21, after Serra da Freita's re-assembled climbs re-keyed their whole context), two identity
rules refuse a delivery with a named reason (422 `climb_rules_refused`), so a producer holds the climb instead of
re-assembling it. Both are new reasons only, with no schema or rules-version change:
- `duplicate_container_same_source`: the delivery would create a NEW region, area or sector with the same name (case,
  accents and punctuation ignored; a prime counts) under the same parent as a live one of that kind holding this source, a
  NEW parking with the same name within 100 m of one, or a NEW cliff or boulder with the same real name (not "Unnamed …")
  under the same parent within 50 m of one. Bringing back an ARCHIVED twin counts as new. Deliver the existing identity,
  adding the new subject's aliases to it.
- `delivered_alias_owned_elsewhere`: a delivered record's id or alias already belongs to another owner record (before
  2.8.4 this was a 409 `DELIVERY_CONFLICT`, "A delivered alias belongs to another record"). If the alias reached that
  record after the assembly read the owner (created, or its record a MERGE target, after `assembly.completedAt` less
  10 minutes), it is still a 409 `DELIVERY_CONFLICT` ("moved to another record after assembly"): re-read and re-assemble.
The owner logs one `climbing-delivery-refused` line per refusal with the record ids. A re-delivery may add new aliases to a
record it already owns: they are adopted onto it, and aliases are never removed by a later delivery.

From owner 2.6.6 (user decisions 2026-11-20, docs/climbing-core.md "Drawn and same-book parkings"):
- a PARKING at SKETCH precision (a parking the guide only draws, placed by calibration) needs its drawing as
  `spatial.evidenceIds` in the delivery (422 `sketch_parking_evidence_required`), states no `parkingEstimate` (the owner
  issues `GUIDE_SKETCH`, from 2.6.7 only while the flag is on), and is refused with 422 `sketch_parkings_disabled` until
  `CLIMBING_SKETCH_PARKINGS` is on;
- a parking printed by another source of the same book is named with a *served-by* contribution: the printed parking's
  owner id, `assertedFields: ['sectorIds']`, the naming source's sectors, sources and evidence, and the rest copied from the
  owner's current record. A stale copy is 409 `SOURCE_REVISION_CONFLICT`; one naming no live printed parking is 409
  `DELIVERY_CONFLICT`. A served-by contribution never creates, moves, names or re-parents a parking.

**Withdrawal until complete.** A producer withdraws an accepted climb with
withdrawal kind `PENDING_COMPLETION`. The record is hidden even when people edited
it; corrections, votes, ratings, aliases and history are kept, and the next
accepted revision of the same climb restores it with every correction on top. The
older pipeline's imports are retired by the owner operator
`retire-unverified-imports MUTATION_UUID [PREVIEW_SHA256]`: incomplete climbs are
hidden the same way, unchecked approach geometry and the owner's extensions on
imported approaches are withdrawn, and context no remaining climb or person uses
is released. The preview runs in a read-only transaction and proves that it
acquired no transaction id; apply plans again under the write lock and refuses a
changed plan. It never touches the producer's `rocksuite:` contributions.

**No unverified approach geometry.** Every delivered PATH_SEGMENT carries
`traceComparisons`, each bound to approach evidence the owner issued:

- `mode: TRACE`: chunks of the compared source stretch (at most 512 points,
  chained end to start from vertex 0) with outcome `GUIDEBOOK` (the guide's line,
  kept) or `ALIGNED` (the accepted alignment rule matched mapped ways or trails);
- `mode: ROUTE`: one connector between two known endpoints, routed over the
  pinned Valhalla pedestrian graph. `ROUTED` is the route's exact coordinates,
  presented solid as a walking path from OpenStreetMap via Valhalla. Only a
  definite `NO_ROUTE` inside coverage allows the exact straight `[from, to]`
  estimated connector, presented dashed and labelled "Unverified"
  ("Não verificado").

Each entry also names `proofSha256`, the pinned `graphSha256` (the navigation
image digest), `chunkId` and `traceSha256` (sha256 of the canonical JSON of the
compared coordinates). Outside Valhalla's coverage nothing is compared and the
approach carries text directions only. Text-only approaches keep importing as
directions; approaches people draw in RockDev are unchanged, and the owner draws
nothing onto imported approaches.

The owner issues `rocksuite.approach-evidence.v2` through
`POST /v1/climbing/sources/:id/approach-evidence` (one `trace` or one
`route: {from, to}`), records every proof in `climbing.approach_evidence_receipts`
(migration 024) before replying, and at intake checks each comparison against
that ledger: the proof exists for this source, coverage is INSIDE, the graph
matches, the stretch hash matches, chunks chain, and the delivered geometry equals
the owner's own reproduction of the comparison. A failure is HTTP 409
`approach_valhalla_verification_required` with `detail.reason` one of
`receipt_unknown`, `receipt_source_mismatch`, `graph_mismatch`, `outside_coverage`,
`stretch_mismatch`, `chain_broken`, `geometry_mismatch` or `route_mismatch`.
Unreferenced proofs are kept for 30 days; proofs an accepted delivery used are
kept as its evidence.

### Valhalla answers

A comparison result is issued only for a definite graph answer. `NO_ROUTE` and
`NO_MATCH` come only from Valhalla HTTP 400 responses with an allow-listed
`error_code` (no route: 170, 171, 442; no map match: 171, 443, 444). Every other
condition (limits such as 154 or 172, parse errors, timeouts, outages) issues no
proof (503 `approach_trace_unavailable` or `approach_route_unavailable`) and is
retried; a failed or unreachable call is never a result. Route endpoints must lie
within 10 m of a mapped pedestrian edge (the alignment radius): each location sets
`radius` and `search_cutoff` to 10 m, so a farther endpoint is a definite 171, and
the route starts and ends exactly on its endpoints. Pedestrian costing allows every
SAC scale, since approach walks use mountain paths.

Confirmed 2026-11-18 against the pinned navigation image
`cabo-production-import-20261118-geography-navigation@sha256:3c1bed6387c44a232d777ab59ad243cc406cbc274d7d2ce688345836c6dd4345`
with read-only requests:

| Condition | HTTP | `error_code` | Treatment |
| --- | --- | --- | --- |
| Route endpoint 2 km out to sea, `search_cutoff` 10 m | 400 | 171 No suitable edges near location | NO_ROUTE |
| Same endpoint with `radius` only | 200 | routed 1.8 km | why `search_cutoff` is set |
| Trace at sea, `map_snap` | 400 | 444 Map Match algorithm failed to find path | NO_MATCH |
| Lisbon to Porto on foot | 400 | 154 Path distance exceeds the max distance limit (250 km) | unavailable |
| Two-point trace across 300 km | 400 | 154 (200 km limit) | unavailable |
| Route without locations | 400 | 110 Insufficiently specified required parameter | unavailable |
| Mainland to Berlenga; mainland to Ilha do Pessegueiro | 200 | routed (15.5 km; 0.17 km) | ferries and links exist |

170 (unconnected regions), 442 (no path) and 443 (exact route match failed) stay on
the allow-list as Valhalla's documented definite answers; no tested input produced
them on this graph. Re-confirm the table whenever the navigation image changes.

## Human review in Rockdev (2026-11-24)

Machine checks, assembly and delivery rules stay in Rockingest. A machine-clean
delivery is stored accepted and is public in Rockdev and RockDB. A delivery that
still needs a person sets `assembly.humanReview` to `REQUIRED`. The owner stores
that record pending: Rockdev shows it with the same editors used to create a
place, and RockDB does not, because `readable_ids` omits a pending record the
way it omits an archived one. The editor's active map and list use
`editor_outline_ids`: a pending record is visible and a pending child can move
the editor outline, while an archived record stays out. The published outline
stays on `readable_ids`, so that child does not move RockDB. A missing flag means accepted, so a producer that
has not moved over stays public. An already accepted record is never put back to
pending; a later delivery that still needs a person waits as an overlay, and
RockDB keeps the last accepted field values.

Saving an edit does not publish. Submit is `ACCEPT_REVIEW`, authorized by
`rockdev.review.accept`. It accepts that record, its still-pending ancestors,
and, for a sector, its pending parkings and approaches. Each accepted revision
writes one row to `climbing.review_receipts`: the delivered value, the accepted
value and whether it changed, for each source-owned field. The receipt carries
no source text, prompt or model output. Rockingest reads them with the producer
credential at `GET /v1/climbing/review-receipts`, in pages of at most 50 ordered
by `(created_at, record_id, revision)`. A pending record is not a learning label.

#### Documentary writer capability negotiation

The authenticated Rockingest producer can explicitly negotiate
`GET /v1/climbing/climb-delivery-documentary-capability` (Catalog relays the
same existing producer authority). The separate strict
`rocksuite.climb-delivery-documentary-capability.v1` response contains only
`contract` and `documentaryPhotos: boolean`. It reflects the owner's effective
`CLIMBING_DOCUMENTARY_PHOTOS` gate, defaults false, cannot alter the flag and is
never cached. Browser/cookie, wrong producer, query override or non-GET requests
do not grant a writer capability. Legacy clients continue to receive the
identical Rules 8/9 capability response; a legacy owner without the new route
is explicitly unknown to a capability-aware producer.

This is read advertisement only, not admission of any source media, and
not authorization to enable the flag. Upgrade owner/relay/producer readers
first; independently qualify the actual public photo/media readers before the
external operator sets the existing reader-checked documentary gate. A false
or missing answer retains prior immutable refused work without repeated POST.
Owner acceptance continues to require exact source/approval/asset evidence,
the same protected source contribution verifier, and normal ledger state.
Rollback the flag to off (or release rollback) without changing existing
documentary receipts or their protected read representation.


#### Documentary photograph reader continuity (2.15.3)

A captioned documentary source photograph is an attributed, independently
identified photograph of its own climb. It is not the prepared rock
photograph, a route line, an original topo or a topo waiting for cleanup.
The strict Explorer short media item, complete record and resolved media all
retain the same optional `documentaryPhoto` source/document/subject/evidence
identities and original hash. Ordinary photos and old vaults without this
optional object remain valid; absence of the field is not a documentary
claim. Offline snapshots and exported Explorer pages carry the same short
projection as detail and list reads.

The shared photo card displays it as a documentary photograph, with its
existing attribution and accessible name and no route legend, topo-editing
action or per-image cleanup/line status. It cannot replace another view by
matching bytes and it never satisfies a missing rock-photo/drawing
requirement. Actual climb-level processing and other valid photo topologies
remain visible. Deploy strict client decoders (Catalog, RockDB and RockDev,
including offline and exports) using 2.15.3 before the owner begins emitting
this additive strict DTO property. Reader rollout and rollback must keep the
owner and clients mutually compatible; turning off new writes does not remove
previously authorized documentary reads. No migration or new writer permission
is involved in this reader change.
