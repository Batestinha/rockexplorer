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

## Parking, walking approaches and original maps

A source-identified parking place can serve several sectors. Preserve printed or field coordinates and the explanation of where to park. A pin inferred from the start of an explicitly associated trace or a nearby publicly accessible road carries its basis and the public label “Estimated parking”.

Keep the complete source directions, original georeferenced trace, source edition and observation. An approach starts at its associated parking and ends at the first sector entry. Rockingest compares stretches with the pinned pedestrian Valhalla graph and the shared Trails network. A unique corresponding path within 10 metres may replace a stretch. Competing forks, parallel paths and unsupported matches preserve guide geometry. A physical trail can be traversed in either direction or between interior points. Each use binds its section and revision. A later field edit goes through RockDev Trails, then the owner republishes the revision to both apps.

A drawn unmapped stretch is a guidebook-sourced Trails section. Text with two established endpoints can supply one estimated connector. With one endpoint the directions remain textual. Both maps draw estimated connectors dashed. Walking directions present each contiguous gap as one estimated leg and resume at its end. The distance basis records when the geometry includes an estimate.

Original maps are direct assignments to a region, area or sector. Preserve every distinct drawing in reading order and each original page. Facing drawings remain separate. A joined figure requires recorded geographic continuity for each adjacent pair, native relative scale and access to all constituent original pages. Media staging preserves the last complete accepted set until the replacement is complete. Sealed contributions can be uploaded in independently verified pages and become visible in one owner transaction. The published topo image and overlay have their own exact-byte evidence requirements.
