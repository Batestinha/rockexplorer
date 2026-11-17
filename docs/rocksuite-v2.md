# RockSuite v2 authoritative contract

RockExplorer owns canonical climbing records, identity, source resolution, voting
policy, grouping, published topo rendering and shared presentation. Rockingest
assembles verified source contributions with the same immutable package. RockDev
submits factual edits and drawing work. RockDB owns personal logbooks and submits
eligible votes; it does not override owner-issued records in its presentation.

The accepted design for this implementation is:

- Problems and routes describe climbing; boulders and cliffs describe physical
  rocks. Either rock may hold either kind of climb. Pitches are counted separately.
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
- Verified source portions are visible while processing remains pending/failed.
  Visibility, inventories and completed imports are distinct measures.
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
