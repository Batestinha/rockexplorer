# One climbing system

The current climbing-place/discovery-lead distinction is defined by the [shared discovery contract](https://github.com/Batestinha/rockexplorer/blob/main/docs/discovery-leads.md): Busted is a negative lead outcome; successful containment/conversion retains lineage on the resulting climbing place. Archived climbing places are never map-visible.


## RockSuite climb delivery direction 2026-11-14

RockSuite is the collective name for Rockingest, Rockexplorer, RockDev and RockDB,
without a separate repository. Its shared climbing model is the suite's language.
The [accepted climb delivery contract](https://github.com/Batestinha/rockingest/blob/main/docs/rocksuite-climb-delivery.md)
moves the conversion of **Raw Facts** into the **RockSuite Language** to
Rockingest. Raw Facts are internal source observations, even after review;
**RockSuite Records** are the assembled shared representation. Rockingest enforces
the model and connected hierarchy before queueing one **RockSuite Climb** for
delivery. Raw Fact delivery and receiver-side source repair are forbidden in the
replacement contract. Rockexplorer checks and maintains delivered climbs without
reconstructing their meaning or source hierarchy. The import unit is one climb,
with its supporting context. A genuinely incomplete climb, including an unnamed one, may be imported with
source-supported whereabouts and its omissions shown; unfinished extraction, reconciliation or topo work remains pending or
failed. Grade and other characterisers can be added later.

Version 1.27.0 introduced the climb boundary with climbing migration 018. The
producer-owned assembler, byte staging and both application adapters must be
upgraded together before runtime cutover is complete. Earlier implementation
milestones below retain the history of the previous fact-delivery architecture.
Existing records, corrections, source history and stable aliases survive it.

Current imports use `rocksuite.source-contribution.v2` under delivery rules 5
(package 2.1.0, migration 024): complete climbs only, and approach geometry only
with Valhalla comparisons the owner verifies against its own evidence ledger. See
[rocksuite-v2.md](rocksuite-v2.md). Climbing gyms arrive separately as
`rocksuite.facility-contribution.v1` (facility rules 1, package 2.2.0, migration
025); see [rocksuite-facility-contribution.md](rocksuite-facility-contribution.md). The owner validates supplied
records and commits one climb, its context and an immutable receipt atomically.
Network proof checks run before taking the shared write lock. Exact receipt
lookup supports lost acknowledgements; canonical import heads support merges,
withdrawals and counts without relabelling legacy fact receipts as imports.
Only the editor retains its separate reviewed-edit transport; Rockingest Raw
Fact intake returns 410 and never invokes source projection.

The active kind set has no low cliff. Migration 018 converts current low-cliff
records, corrections and contributions to BOULDER while preserving identity,
children, media and original historical snapshots. Historical decoding happens
after original content verification. New records have only PUBLIC visibility.

Version 1.28.0 supplies the same `disciplineMix` in editor places and viewer
details, calculated once from the complete authorized owner snapshot. A region,
area or sector's ring includes its active unlocated children. Viewport bounds,
pagination and opening a branch never change that whole-place summary. Archived,
busted and merged-away branches do not contribute. Both applications preserve
this value; only historical offline records without it calculate from their
saved children. This is presentation of accepted records, not source assembly.

Preparation rules version 3 require each new delivery's physical rock to have
a source-supported point (precise, approximate or sketch, with uncertainty
retained) and a complete sector → area → region chain. A problem belongs to a
boulder; a route or pitch belongs to a cliff. Pitches retain their route
association. Text-only rock whereabouts and missing parents remain historical
evidence and pending recovery; they cannot satisfy a new import. Historical
rules version 2 envelopes remain decodable.

Containers need no supplied positions or footprints. A sector is a group of
one or more boulders/cliffs; its geometry derives from their positions. An area
contains sectors and derives its geometry from their complete outlines. A region
contains areas and derives its geometry from theirs. The shared definitions are
`src/climbing/container-definitions.ts`; the owner calculates the same geometry
for imported and editor-created groups. Source grouping remains explicit and is
never replaced by automatic distance clustering. Original maps, boundary
observations and human corrections remain immutable evidence; their coordinates
do not override the child-derived shape. Map absence still needs verification.

The owner derives all three levels bottom-up, partitions sibling overlaps and
keeps descendants inside their parents. Pins are interior points of those
shapes. An entirely unlocated branch has no geometry; a container pin never
locates a child. Moving, reparenting or archiving a boulder or cliff invalidates
its ancestors. Reconciliation publishes only changed shapes through ordinary
revisions, including existing imports, without rewriting source contributions.
Refresh algorithm 9 forces a comparison after rollout. Manual geometry commands
for containers are refused; edit child positions or membership instead.

Topo photos carry the exact source, pages, original/output hashes and independent
cleanup verification; their lines bind to the resulting photograph. Approach
distance, steepness, exposure and preferred-route ranking are producer-owned
records. Missing access and uncertain comparisons remain visible. The audited
`withdraw-source` operator previews a source-scoped plan and requires its exact
hash to apply; changed records advance ordinary replica revisions. Identities,
history, media evidence and independent human edits are preserved.

Version 1.30.1 shares the existing terminal and authored-trail routing functions
with the import producer. The editor's terminal pass reads complete current
RockDev trails, including their topology, instead of treating a saved approach
slice as the whole path. Both callers follow eligible trails or the pinned OSM
network to the sector's first border crossing and preserve the source geometry.
There are no place, source or coordinate exceptions.

The authenticated, read-only `POST /v1/climbing/sources/:sourceId/approach-evidence`
boundary returns request-bound geographic evidence through RockDB's existing
producer transport. It contains fresh full-trail sections and the complete
bounded OSM shard selection, with integrity checks and a 48 MiB response limit.
Missing or unavailable provider evidence is a retryable failure, not an empty
network. Rockingest verifies this evidence and computes a separate terminal
segment before distance, access classification and ranking. Its original source
segments remain unchanged; an unsupported gap remains incomplete. The owner
does not reroute delivered, classified source approaches. This release adds no
database migration; deploy the owner and RockDB evidence boundary before the
producer that calls it, and pin both viewers to the same immutable artifact.

## Existing implementation

Accepted direction, 2026-11-05: Rockexplorer owns the climbing records and their
rules. Rockdev edits those records, RockDB reads them, and Rockingest contributes
source evidence. Geography remains a separate Rockexplorer service. Platform
continues to own identity and authorization.

Live status, 2026-11-07: the authority cutover is active. Rockdev and RockDB
use the shared owner, with current caches and their former canonical writers
fenced. The 22:33 UTC owner audit covered 5,407 records with valid hierarchy,
including archived records. Owner schema 10 enforces immediate parent types;
Mito's formerly nested sectors now belong to their existing area. The authority
cutover is complete. App acceptance and all 396 native source-topo imports pass.
Mergin field sync remains incomplete; its historical backlog and receipt issue
are recorded at the end of this document.

## Historical public-record and place-import cutover (2026-11-13)

The place-based import unit in this historical entry is replaced by one identified, possibly unnamed
climb with source-supported whereabouts in version 1.27.0. It is retained here as the previous cutover record.

Climbing records have no private or members-only state. The V1 `visibility`
wire field is fixed to `PUBLIC` and cannot be edited. Authentication, protected
source evidence, media permissions and real-world land/facility access retain
separate rules. Schema 17 audits changes to current record metadata without
rewriting immutable source payloads or history; the history decoder supports
older snapshots.

Source facts may arrive in any order. The first settled boulder or cliff selects
its sector, area and region for one atomic owner transaction. Later neighbours
reuse those identities. Parent-only facts remain source evidence until there is
a climbing child. Source-only empty ancestors retire after their last child is
withdrawn; independent editor work remains reachable. Missing climb descriptions,
route lists and coordinates are reported without hiding an established climbing
place. A place without a defensible point appears in lists as unlocated.

Rockingest releases settled subjects while other source branches reconcile.
Unresolved identity, unfinished evidence and coordinate rereads continue to hold
the affected subject and its descendants. Native fact approval and delivery
receipts remain the publication boundary.

## Invariants

- A region is a root; a known area parent is a region; a known sector parent is an area.
  No container may skip a level or contain another container of its own type.
  The owner validates writes and parent-kind changes, and a deferred database
  constraint also protects the graph. A genuinely incomplete import may have an
  unknown parent only with the producer's explicit, established omission.
- Complete climbs have a sector, area and region. Imported physical rocks share
  their climb's sector when known. Every imported container must support that
  climb; missing ancestry cannot produce an empty area or region. Search areas
  are discovery context, not physical parents. Located editor creations can be
  grouped atomically; an unlocated editor creation must select a sector.
  Earlier migrations retained orphaned history under explicit unlocated
  organizational containers; these add no observations.
- An object has one permanent identity. Existing source, development, publication,
  media, logbook and offline identities remain resolvable aliases. Publishing
  adds source claims to that identity; every active climbing record is public.
- Source observations are immutable claims, not authoritative overwrites. Human
  corrections survive subsequent imports. Retractions remove their evidence and
  derived values without erasing independent evidence or human work.
- Rockingest assembles source names, parents, geometry, precision, development
  stage, characteristics, parking and approaches against the shared definitions.
  The core materializes those delivered records with retained human corrections.
  Applications use the same authoritative results.
- A parking can serve several sectors, and a sector can have several parkings.
  Each complete approach has exactly one owning sector. Different approaches can
  reuse any number of path segments, including all their segments.
- Source-established boulders, sectors and areas are advanced development. Source
  containers retain their stated identity and are exempt from distance merging;
  generated containers follow ordinary grouping rules. Approximate positions stay
  visibly approximate. Unlocated evidence must never acquire invented precision.
- Learning uses independently established physical places from either source
  evidence or development. Development stage and spatial training suitability are
  separate. Precise positions can supply object labels; a reliable approximate
  position or source-stated containing polygon can supply a weaker area-presence
  label (at least one climbing boulder somewhere within it). Area labels do not
  label each contained candidate, imply density, or establish negative terrain.
  Entire uncertainty areas must stay within a geographic evaluation partition.
  Parking and approach coordinates alone do not establish a boulder-bearing area.
  The scanner may use positive area bags as a bounded additional training loss.
  Candidate identity stays latent; it never writes those candidates back as
  confirmed boulders. Full retained scan coverage, complete-area partition
  separation and independent object validation are required. Empty bags remain
  missing-detection evidence. Whole bags exceeding a processing bound are retained
  but not partially sampled into fabricated positive bags.
  Predictions cannot certify themselves. Corrections and withdrawals
  invalidate affected examples and models; a physical place is counted once.
  Missing detections remain evaluation evidence, and unlabeled terrain is not a
  negative example.
- All climbing records are public. Authorization for editing and protected media
  is separate; the applications read the same canonical record identities.
  Genuinely missing ancestry is explicit and requires source evidence.

## Migration and verification

On 2026-11-06 the user requested activation now, with wider workflow testing and
repairs after activation. The 1.12.0 cutover release adds mandatory ancestry,
shared parent selection, source review and complete editor lists. The checked
backfill was installed and both applications activated at 11:33 UTC. Legacy
canonical writers are fenced; unconnected specialist workflows retain their
work and return a retryable error.

The release records the exact migrations, old and new images, backfill counts
and aliases, comparison results and recovery boundary. Now that the owner is
live, recovery must preserve all subsequent owner changes; simply restarting
the old application writers would create competing authority.

1. Move shared semantic definitions and reducers into this repository. Both
   applications and ingestion consume the same pinned release. Eliminate copied
   characteristic and learning eligibility rules.
2. Introduce the climbing core database and service with transactional history,
   source claims, human corrections, stable aliases, revision checks and an
   ordered change feed. Qualify duplicate delivery, replay, merge, withdrawal,
   access ownership and audience isolation against PostgreSQL.
3. Backfill through bounded exports, retaining identities and evidence. Compare
   visible trees, parents, access, media and learning evidence before switching
   each consumer. Old endpoints remain compatibility transports for saved links
   and queued edits, not independent sources of truth.
4. Route editing, ingestion and reads through the core. Preserve specialist
   scanner, Drawpile, Mergin and community services as consumers of core IDs.
   Exercise offline edits, imported topology and human corrections end to end.
5. Deploy qualified immutable releases, verify live workflows, and remove
   superseded authority and task-owned temporary resources.

## Implementation record

The entries below retain the preparation history. Statements that activation
was pending describe their recorded milestone, not the current live status.

Work starts from Rockexplorer a8163d74, Rockdev db498677, RockDB ef218fcb,
Rockingest 69c67d95 and Platform 1a101918. The stopped Claude checkouts were clean.
Production ingestion was still 6bc7d45d; its access-reading change was not live.
Changes are being prepared on `feat/rockexplorer-core-20261105` in these five
repositories. No core authority switch has been performed.

### Prepared implementation

The shared package now owns characteristics, approved source-fact envelopes,
structured access claims, learning eligibility and bounded area-bag learning.
Rockdev and RockDB re-export those definitions for existing callers and pin the
same 1.8.1 artifact. Rockingest validates its structured claims using generated
JSON schemas with a checksum manifest. Existing clients keep their wire formats.

Rockdev preserves explicit position accuracy for direct and reconciled Mergin
edits. The scanner accepts independent approximate source positions and retained
development positions as area evidence. Source-stated containing polygons are
also supported; automatically drawn display boundaries are not measurements.
Unknown accuracy remains unknown. A fully assessed point-cloud region is needed
before a nonempty area bag contributes to ranking. Object examples, area evidence,
geographic partitions and scan jobs are retained together in model snapshots;
source corrections, withdrawals and scanner withdrawals invalidate dependencies.
This additional learning does not qualify or activate the six modular detectors.

The climbing database/store now has a separate TLS HTTP service, a Platform-owned
authorization boundary, merge handling, checked owner-export conversion and
transactional backfill. The API forwards the original human credential to
Platform and binds each decision to the application, operation and command hash.
It does not accept caller-supplied actors or visibility. Structural audience
checks precede pagination; scope changes also evict affected descendants from
saved change-feed caches. The new editor
action creates one approach per sector while sharing segments; enforcing that
rule for historical and offline writes is still part of the authority migration.

Application reads, edits, source delivery and specialist/offline adapters still
need their checked authority switch. Existing application-owned tables remain
authoritative until that switch; running a shadow core is not the cutover.

### Backfill qualification

The operator accepts private, repeatable-read NDJSON exports produced by each
owner's `scripts/export-climbing-core.sql`. `convert`, `plan`, `backfill` and
`compare` preserve every exported row and checksum, validate the full relationship
closure, and require the reviewed snapshot hash. Supporting assets retain their
own provenance without acquiring an invented climbing identity. Recorded aliases
take precedence over retired bindings; a former container converted to a landmark
keeps its identity without absorbing its former containing area. Drawn and
undrawn versions of the same problem preserve both histories under one ID.

The third disposable restore accounts for 4,062 identities, 14,741 aliases and
109,464 original rows; all records, aliases and retained originals match their
snapshot hashes. Snapshot `37609a15-a4c7-4ce3-819e-4a8ddf064c1b` has SHA-256
`d125fb813aedc61139035d2daa59fdc2041075cc0da3d4f4e7fa957d8963021d`.
All 3,248 exported viewer items resolve uniquely. Names, point positions,
footprints, media identities and media metadata agree. The six additional visible
records are the retained path segments underlying approaches; those components
are not independent viewer list entries. Shared approach presentation reproduces
all six displayed approach lines within 1e-8 degrees while preserving authored
geometry, path evidence and sector preference. Five low cliffs retain their real
subtype, and approaches now identify their owning sector. Bare map annotations
remain private; unpublished media do not become published during conversion.

The wider comparison found 43 grade-string disagreements and 20 description
disagreements, plus 126 structured grade alternatives that the viewer exposed as
raw values. For all 43 grade strings, the core agrees with the latest approved
scalar source claim. The viewer's unordered aggregate can select another claim.
These are not permission to overwrite a human correction: all claims and
original payloads remain retained, and shared resolution must replace that
ordering discrepancy before cutover. A fresh synchronized export and checked
read/write adapters remain release gates. No production climbing database has
been populated or made authoritative.

Current checks: all 333 shared/service unit tests pass in one bounded-worker run
(32 integration/environment cases skipped there), both browser fixtures pass,
and all 14 isolated PostgreSQL core tests pass. These include the typed client,
independent development evidence after source withdrawal and cache visibility
regressions. Platform's
35 authorization/route-isolation tests and API typecheck pass. Client transport
forwards the original human credential, validates bounded responses and fails
closed; application adapters do not yet use it.

The deployed 1.8.1 shared artifact resolves grade and description text from the
latest current scalar claim for the authorized audience. Structured alternatives
remain evidence. The converter uses retained import baselines to distinguish
source values from local corrections and never attributes native media or topo
metadata to a guidebook. Schema version 4 tracks projection dependencies, so
hiding a climb refreshes any containing topo and hiding a sector removes its
parking link from saved records. The change feed returns current authorized
projections, never formerly public media or historical private content.
The fourth restore, including corrected source baselines, matches all 4,062
records, 14,741 aliases and 109,464 originals under schema 4. Snapshot
`cb16ea5c-43ec-48ba-a12f-24d60570c45c` has SHA-256
`22f20c0c9a9c5d4b366057502e3f3d4a78144fc3ec448cf1d2e117de2480bb76`.
Consumer checks found an import-order cycle in the first 1.8 candidate; 1.8.1
moves point primitives below the record/path modules and tests each independent
entry in a fresh process. The 1.8 candidate was not deployed to either consumer.
The subsequent converter fix keeps withdrawn source defaults out of editor
corrections, allowing a later approved revision to revive a source-only record.
It passes the converter suite but needs the final synchronized backfill; the
fourth disposable snapshot predates that fix.

### Application deployment, 2026-11-05

Rockdev `f66e59a7`, RockDB `5809408`, ingestion `e931868b` and Platform
`3e17c16e` have been built from recorded trees and activated. Rockdev migrations
360 and 361 applied; all 366 immutable migration files verify. RockDB's 45
migrations verify without a schema change. Isolated image checks and live
application health, protected-route denial and static-asset checks pass.
Ingestion's qualified code image passed 18 tests and was activated through its
direct-release controller, retaining all 626 waiting jobs and its parser runtime.
Platform's dedicated climbing authorization boundary is deployed; it retains
existing identity and grants. Its explicit readiness and private-boundary checks
are recorded separately from application Docker health checks.

The shared-package follow-up is now live: Rockdev `392b097f` and RockDB `1a2ea3b`
both consume package 1.8.1 from Rockexplorer `871f0e8`, artifact SHA-256
`2d48d1ba8e1a159f47d0ff40257abf2d2e8c6e66a5b6d986130688afd201ecf7`.
All eight changed role images pass isolated checks, including independent path
module imports. The same 366/45 migration files verify with no new migration.
Live readiness, protected-route denial and browser assets pass for both apps.
Receipts and the previous image configuration are in the `shared-1.8.1` child of
the retained release directory below.

The next intake boundary can verify existing producer approvals against Platform
and obtain fresh seals from Rockingest or Rockdev, retaining their exact source
and reviewer bindings. Nineteen focused boundary, authorization, proof and intake
tests and the backend build pass. Platform `9154d8f0` adds the dedicated producer-approval route and is now
deployed (2026-11-06). Its readiness and both producer authentication boundaries
pass live checks. These intake modules are not yet a running core delivery path.

Schema 5 adds immutable source revision and delivery ledgers. Fact heads,
canonical record changes, visibility-dependent cache events and the receipt can
commit in one transaction. Current approval and source proof are checked after
acquiring the write lock, including on replay. Automatic derivations record
`service:rockingest` as their actor rather than attributing a new decision to the
person named in a historical envelope. Producer credentials are distinct from
editor and viewer credentials. The existing versioned delivery envelopes remain
unchanged. Twenty-two PostgreSQL transaction tests pass; three source-mapping
tests cover approximate area evidence, generated display geometry and retained
editor characteristics. The complete source-tree mapper and application adapters
remain activation gates.

The fifth disposable restore also imports the full predecessor history from
hash-checked owner exports: 62,578 source revisions and 28,436 current heads,
through sequence 62,608. These match the retained originals, alongside all 4,062
records and 14,741 aliases. Snapshot `40236346-9889-48e5-9e6e-1a6fb561fa3f`
has SHA-256 `17ad2a1294f08ebb7a416a515e77451c995bf4874404cfafd690f5de4b262109`.
The rehearsal caught and fixed the source export envelope handling and collects
table statistics before checking the full predecessor graph. A subsequent source
revision can continue its original chain. This rehearsal includes the withdrawn
source-default correction, but still uses the earlier exports; a synchronized
final export is required before authority changes.

The runtime source mapper now resolves permanent identities and source topology
inside the same transaction as intake. Structured access creates parking,
single-sector approaches and authored segments. It computes each audience's
topology from that audience's inputs. Unnamed leads stay private and unlocated;
withdrawals remove their source evidence. Independent editor work retains enough
private, unlocated context to remain reachable after its source hierarchy is
withdrawn. Development observations supplement current source observations rather
than freezing a copy of them. The operator now uses this same resolver for source
baselines, so generated geometry cannot become a fabricated editor correction.

The sixth snapshot preserves all 4,062 identities, 14,741 aliases and 109,464
originals. Snapshot `d3f9a18b-a3c4-4a57-9ef7-5e9d119351d7` has SHA-256
`00e52ce36c02f1640172b43be8cad729b79479f0a983ffa479c566dd33feebdb`.
Its runtime projection is already stable: a full source refresh requires zero
record changes. Against the fifth snapshot, names, parents, stages, coordinates,
grades, media and characteristics agree. Only evidence ordering and current
references to withdrawn sources differ; their immutable history remains retained.
The focused run passes 58 unit tests. Nine PostgreSQL source tests pass, including
the complete mapper, rollback, replay and independent approximate field evidence
after withdrawal. Production startup now requires the private intake provider and
producer configuration. This code is not yet deployed; consumer adapters,
legacy delivery compatibility and the synchronized final backfill remain gates.

Release receipts and narrow rollback backups are retained on strongsidecar under
`/var/lib/topomare/releases/rx-core-20261105`, owned by the Topomare application
release coordinator. Backups remain until the authority cutover is accepted and
its rollback window closes, no earlier than 2026-12-05; receipts remain as service
history. These deployments add the agreed learning and shared-definition changes.
The broader record-ownership cutover is still pending.

Before builds, exact unused, unshared BuildKit cache records were removed under
the host storage lock. This reclaimed 81,601,601,536 bytes (76 GiB) on strongsidecar's
hot SSD. The platform-owned cleanup receipt is
`/var/lib/topomare/storage-reclamation/rx-cutover-20261105/buildkit-cache.json`.
Service images, persistent data, releases and the shared builder were preserved.

### Shared editor and viewer adapters, 2026-11-06

Package 1.9.0 adds an atomic editor command batch, authorized archive reads,
current source-evidence reads, saved-reference resolution and one explorer query
and presentation implementation. Hierarchy, counts, aliases, media, clipped
approaches and offline selection closure are resolved from one authorized owner
snapshot. Visibility changes invalidate its opaque snapshot token. The viewer
transport is being connected; community/background work and the editor's
specialist adapters still need their checked switch. These changes are not live.

Explicit bouldering sectors/areas can now supply bounded presence evidence from
source-stated polygons. A generated display marker may move within that polygon
without erasing its meaning; a marker outside it or subsequent contrary evidence
does not preserve the label. The retained-source rehearsal admits 30 such areas
and rejects three without usable bounds. Development facts preserve measured
accuracy, actual stages and low-cliff/parking kinds. Ingestion consumes the same
generated registry, including spatial claims, relations and disciplines.

Qualification: 370 tests pass in the complete shared unit run, with 45 database
or environment cases skipped there. Twenty-seven isolated PostgreSQL tests pass;
both browser fixtures pass with the installed Chromium. Subsequent explorer
reference/transport checks pass separately. Ingestion's generated-schema and
spatial checks pass 20 tests. The full-data source projection ran in about nine
seconds with 468 MiB peak RSS. Schema 6 adds editor archive reads; the retained
sixth backfill predates this schema and the area evidence update. A synchronized
final conversion/restore and all consumer workflows remain activation gates.

### Verification on the migration branch

The next prepared package is 1.9.2, from `56a31202`, SHA-256
`862d8abe66010ad354396989c8bcb7000fabdfa1a318d89e8934317cadedf2f1`.
Both consumer checkouts pin that same immutable archive. It adds separate,
read-only maintenance credentials: Rockdev receives canonical specialist records;
RockDB's community worker receives only identities, aliases, availability, kind
and grade. Maintenance credentials cannot authorize human reads or edits.
Replica cursors, record revisions and derived inputs commit together. Archive
dependencies and newly adopted aliases are included in the owner change feed.

RockDB `859d4423` connects explorer reads, saved links, logbooks and community
grade computation to the owner. Existing entries, curator controls and official
beta history retain their original references and resolve through owner aliases.
Collection contents are captured under the original human authorization, across
bounded pages with one checked owner revision. Background media and guidebook
work never retains the human credential. A database regression freezes 6,001
problems without truncation and rejects a changing snapshot atomically.

Rockdev's prepared migration 362 adds a disposable specialist cache and accepts
canonical sector/area training labels without inventing boulders. The scanner
uses the shared eligibility rule, requires complete assessed coverage and stops
using unavailable or stale area evidence. Five database learning tests pass,
including non-UUID area identity, archive withdrawal and stale replay. All 367
migrations apply in the isolated database and verify on replay. Precise object
learning, the existing editor workflows and specialist command adapters still
need their checked authority switch; neither application has enabled the core
configuration in production.

Current package checks: 375 unit tests, 29 isolated PostgreSQL tests and both
browser fixtures pass. RockDB's 95 API unit tests, 87 contract tests, 65 web tests,
API/web typechecks, seven logbook/community database tests and three collection
database tests pass. Its new migration 46 applies to empty isolated databases.
These checks qualify prepared adapters, not the production ownership cutover.

- Shared package: 307 unit tests; browser parity and composition fixtures pass.
- Core storage: six PostgreSQL transaction tests, plus 22 core/area-learning tests.
- Rockdev: 248 contract tests and 817 API unit tests pass; 14 environment-dependent
  tests are skipped by that unit command. API and web typechecks pass. The web
  typecheck needs a 3 GiB Node heap for this checkout. The full workspace build
  passes in the guarded container build. Rebuilt API and web images pass runtime
  checks for learning imports, health, retired writes, PWA and isolation headers.
- RockDB: 87 contract tests, 92 API unit tests and all workspace typechecks pass.
  All 39 database integration tests pass with a fresh disposable database per
  suite, as do 45 immutable migrations, replay and seven SQL boundary fixtures.
  The combined suite exposes existing fixture interference; the scope test now
  distinguishes source subjects from their generated containing areas.
- Ingestion: 18 generated-schema, access-reading and delivery-contract tests pass
  in an isolated container.
- Disposable PostGIS: all 366 migration files through `361_area_learning_evidence`
  apply to an empty database with the repository's synthetic historical boundary
  fixture. Replaying the migration runner applies zero files. Four learning
  workflow tests and all 19 source-import workflow tests pass. A later area
  regression also verifies dependencies when candidate measurements and retained
  scan coverage come from different scans; all four learning workflows pass.
- Frontend regression checks cover offline journals, shared approach drafts and
  Portuguese UI messages. Both web production builds pass. Both consumers use an
  identical package checksum. Rebuilt RockDB API, web, media and operator images
  pass their isolated smoke checks, including the packaged climbing definitions.

These development checks are supplemented by the application release checks
above. They do not qualify the still-pending authority cutover.

### Registry credential incident and recovery

Buildx's verbose builder inspection unexpectedly included its embedded registry
client private key in the task log. That diagnostic is disabled. The user
explicitly authorized rotation on 2026-11-05. The registry now trusts a replacement
client authority; Docker and the existing shared builder use the replacement
publisher credential. The old credential and anonymous requests were rejected by
TLS. The new credential succeeded through Docker and through the shared builder's
credential files. The shared builder retained its existing cache and volume.
Temporary private keys and the previous registry container were removed.

The persistent owner is Topomare's registry service. Its replacement container is
`5a5efab015e151d77063ec2ad062363c3c8b16a960d9f42e05a495a94ed20bd6`, running
the unchanged registry image `sha256:1bc3f1a4432290d5ac3341603f15bf99c5b2feb4a9e3195e530aadc66fbcc65e`.
On `strongsidecar`, the non-secret audit receipt is
`/etc/topomare/rockingest/secrets/local-registry/registry-client-rotation-20261105-core.json`.
The new authority files are `client-ca-20261105-core.crt` and
`client-ca-20261105-core.key` in that directory; its public issued certificate is
`client-20261105-core.crt`. Docker's active pair remains at
`/etc/docker/certs.d/169.254.74.1:5055/client.cert` and `client.key`; the existing
shared builder's pair remains under `/var/lib/buildkit/topomare-registry/` in its
persistent volume. These service credentials remain until their next authorized
rotation. The publisher certificate expires on 2027-11-05 at 18:49 UTC. The audit
receipt remains as service history. No credential bytes are retained in this
repository.

The two application-owned release artifacts remain at
`rockdev/vendor/rockexplorer/rockexplorer-1.7.0-71bef2684a75acc3.tgz` and
`rockdb/vendor/rockexplorer/rockexplorer-1.7.0-71bef2684a75acc3.tgz`, relative to
the containing workspace. They are pinned dependencies, retained until the
consumers replace this release. Both have SHA-256
`71bef2684a75acc33ae52860e4015d1fb7aba006e703261eada0e1165eebe83c` and were built
from shared-package commit `2ed678a7d81183a02737448b61b8a9d8b2948007`.

In the earlier implementation pass, both disposable PostGIS containers, all six validation
images, the task builder and its volume/cache, remote staging, temporary
credentials, local task npm cache, installed test dependencies and task build
outputs were removed. Existing shared images, the shared builder/cache,
production services and persistent data were preserved. The implementation
commits for that pass were Rockdev `a41c64e9`, RockDB `d566531`, Rockingest
`e931868b` and Platform `effe9265`. The current deployment pass has its own
explicitly recorded temporary builder, two disposable databases and staging
directory; those resources remain needed while cutover qualification continues.

### Editor evidence qualification, 2026-11-06

Shared 1.9.3 adds human field observations (including bounded approximate area
presence), granular existing Platform permissions, transaction-bound record and
reference visibility checks, and request-bound immutable media-provider proofs.
Source provenance and drawing metadata cannot be forged through ordinary edits.
Schema 7 retains verified permission decisions and media proofs with mutations.
Explorer media reads require the owner's current authorized graph; topo numbering
remains bound to its rendered revision while names and grades come from current
canonical problems. These changes are not yet live.

Validation: shared/backend builds, 384 full-suite unit tests (50 environment skips),
32 PostgreSQL integration tests, and both browser fixtures pass. After the final
topo and metadata safeguards, the 17 focused tests and both browser fixtures pass
again. Rockdev precise core-evidence learning also passes all six database
workflow tests and its API typecheck; 368 Rockdev migrations apply and replay.
The producer/editor/media adapters and production authority activation remain
pending until their integration checks and synchronized backfill complete.

### Media adapters and Platform follow-up, 2026-11-06

Rockdev `44dc8880` and RockDB `2af767e` pin shared 1.9.3 from
`35a8df1229297efc8e27cbb4b7e09fc93c812421`, tree
`0a5b76707d84a2ffe9308e978cec8e6faf2596b2`. The immutable artifact is
`rockexplorer-1.9.3-53563eed81297925.tgz`, SHA-256
`53563eed812979257727dd87284ec25f0dc41230e7d6c4aa6fb7be1bc054b45b`.
These application commits are not deployed. Rockdev proves native photo bytes
and exact presented drawing revisions through its private provider. RockDB
authorizes media against the owner's current graph before serving cached bytes.
Frozen collections retain the authorized provider reference; downloads and
guidebooks can recover that exact revision without retaining human credentials.

Validation: both API and web typechecks pass; Rockdev's 248 contract tests and
four focused API tests pass, as does its native media/PostGIS integration test.
RockDB's 97 API unit, 87 contract and 65 web tests pass. All 47 RockDB migrations
apply on an empty disposable database, replay, and verify; three collection
integration tests include exact media-reference retention and owner isolation.

Platform source `9154d8f04ae3d8fddac3efff413d320d40a3f360` is now live as
`169.254.74.1:5055/topomare/rx-core-20261105-platform-api@sha256:5849e372409dc5a7a9c78623695a2c7b723d8e484e80edb138e2b0046db221e5`.
The image-only configuration comparison and isolated runtime import pass. The
first startup probe caused an automatic rollback; a bounded readiness wait then
passed, as did both private source-approval routes. Container
`1ca3600e3baf8e54a2aadfda26d3e17ea8751445f1440b3da83e94cb892c2efe`
was verified at 2026-11-06 01:44 UTC. Receipts and the previous image environment
are retained under `/var/lib/topomare/releases/rx-core-20261105/platform-approval-*`.
No grants, credentials or database schema changed in this Platform follow-up.
A bounded read-only ingestion query found 1,617 deliveries, all V2 and delivered;
there was no queued legacy V1 delivery at that check.

Remaining activation gates include the existing editor and offline command paths,
specialist record synchronization, source-topo/proposal compatibility, a fresh
synchronized backfill, separate production climbing runtime and credentials,
application image rollout, and live cross-application verification.

### Retained editor bases, 2026-11-06

The owner accepts a field command against the exact retained revision the editor
saw. Edits to unrelated fields can coexist; a changed value in the edited field
produces a conflict. Characteristics merge by key. The shared client transports
these commands with the original human credential. The private production
Compose template separates API and migration credentials and the climbing
database, and exposes no host port. Neither change activates production authority.

Validation: shared/backend builds, 33 PostgreSQL integration tests and all 13
focused field/server unit tests pass. The full unit run passed 387 tests with
51 environment skips; its one PIN-derivation timeout passed on a bounded,
single-worker rerun (all three offline-key tests).
Both browser parity fixtures also pass using the installed Chromium executable.

Shared 1.9.4 is retained as `rockexplorer-1.9.4-6578babbb7dc467e.tgz`,
SHA-256 `6578babbb7dc467ecb298d0861b26b1db5b0b7d82e068ce79227a97fe0a701de`,
from commit `890595a7c232f00f53d36994fa1aaa7eb5bfd696`, tree
`bbb14a6782dcf1910341294ebe66fadfab4ed40d`. Both consumers pin this artifact.
Rockdev's existing field and offline routes now forward the original credential,
retain an immutable owner basis and command before dispatch, and recover a lost
owner acknowledgement after a field lease expires. Access is checked again on
replay. Existing leases, events and Mergin projection receipts remain intact.
Problem grade edits preserve the owner's grading system. This covers metadata
fields, not yet the structural or specialist synchronization paths.

All nine editor/PostgreSQL workflow tests pass, including both existing HTTP API
instances and offline batches, saved drafts, source conflicts, response loss,
revocation, and problem/parent projection. Rockdev's 821 API unit tests pass with
14 environment skips, and API/web typechecks pass. Its 369 migrations apply,
replay, and verify on the task database. RockDB's API typecheck and 87 contract
tests pass against the same artifact.

A follow-up backend check requires mutation targets to use the canonical ID
returned with their revision. Saved aliases still resolve on reads. This prevents
a merge from applying a saved draft against a different record's revision counter;
all 34 owner/PostgreSQL tests pass. The initial 1.9.4 image is a staged artifact
and must be superseded by this backend fix before authority activation.

### Private production runtime prepared, 2026-11-06

Rockdev `d8e27996` commits the field/offline adapter and RockDB `cf4f0ef` pins the
same 1.9.4 shared artifact. Neither application is using the climbing authority
yet. Nine database editor workflows pass, including rejection of an invalid
offline value without blocking another retained operation; Rockdev's 248
contract tests and both RockDB API/web typechecks also pass.

The separate production climbing database is now at schema 7. Container
`9ca67adb13ba8ad7ca9c981a7ac0cc9771288d49685d43f321578a2bd5966f00`
uses volume `rockexplorer-climbing-postgres`, backed by
`/var/lib/topomare/rockexplorer-climbing/postgres`, on the private
`rockexplorer-climbing-database` network (`10.253.23.0/28`). The runtime role can
write climbing records but cannot create schema objects, import migration
snapshots or update immutable history. The separate migration credential stays
with the operator. No application has either database credential.

The first migration attempt found unreadable bundled SQL files under the
restricted operator UID. No database was reset. Image packaging now assigns
those files to that UID and verifies readability during its build. The corrected
source is `5d54e80d7ca6985ba5dd03e6f5bcc224d358915a`, tree
`376ba92d076c45544188aa884e95f6962f11b886`, image
`169.254.74.1:5055/topomare/rx-core-20261105-climbing-api@sha256:692f91c2cd116269d54fb7ade83c1e329358bf5a912c1629e28519184d733137`.
Private API container
`9aa3bba782baf9d5c0be82a0534443709236f3b02a49ad42c1c299976dc3e80c`
passes HTTPS readiness, rejects anonymous reads, requires an original human
credential, rejects producer reads and replica writes, and returns the expected
empty read-only replica. It has no host port. The database is still empty; a
fresh checked backfill and application authority activation remain pending.

Runtime configuration is `/etc/topomare/rockexplorer-climbing/runtime.env`;
private service material is in that directory's `secrets/` and `pki/` directories.
The service certificate expires on 2027-11-06. New human transport, replica and
producer credentials are separate and remain uninstalled in the applications.
The Compose release is retained under
`/opt/topomare/rockexplorer-climbing/releases/64b4a37855b5d81c2ac14a763c5277af46f87922/`.
Rockexplorer owns these persistent service resources until service retirement.
Non-secret provisioning, image/configuration comparison, migration failure and
readiness receipts are retained under
`/var/lib/topomare/releases/rx-core-20261105/climbing-*`; the previous image
environment is retained for rollback through the accepted cutover window.

### Shared editor inventory and ingestion follow-up, 2026-11-06

Rockingest `5ddaef98` is now active through its direct-release controller. Its
engine and two inference workers use image
`sha256:0d4d4da26c98a652b772efd4c90c7502fbecf25dfb36d6c99df77741b9229b02`.
The unchanged API and the three updated workers are healthy. The controller
retained all 626 waiting jobs, registered the new parser baseline, and ran no
migration. Six generated-schema tests passed inside the immutable image.
The deployment receipt is `rockingest-claims-active.json` under the release
directory above. Ingestion delivery still uses its existing compatible boundary.

Shared 1.9.5 adds an editor inventory projection and the characteristic filter
catalog. Browse paths, stages, archive filtering, problem text, photo associations
and pagination come from one authorized owner snapshot. Independent problem or
approach characteristics cannot be combined into a false match. Nested regions,
unlocated landmarks and opaque canonical IDs remain intact. Every continuation
is bound to its filters and owner epoch. Photo capture times are retained from
native evidence during backfill and may be supplied by a verified media proof.
The private inventory endpoint is editor-only and forwards original credentials
to Platform. This prepares the existing Rockdev browse/search routes for the
owner; it does not activate the still-incomplete map, structural and specialist
paths. Full shared tests passed 393 cases with 52 environment skips, and both
browser parity fixtures passed; the final cursor transport check is targeted.

Rockdev `2f823919` and RockDB `a7c293f` pin the same immutable 1.9.5 artifact,
SHA-256 `0a84d071e7e9f270ad21c037a63e907fe08f13d30d1899bf45e4ec89b3f6d1d7`.
The existing editor browse/search routes use owner records when configured;
unreviewed scanner candidates remain a separate native branch. Mixed pages retain
both continuations without skipping records. The final 23 owner checks, seven
adapter/filter tests, 238 editor compatibility tests, native media/PostGIS test,
and 14 native authorization-provider tests pass. Both application API/web
typechecks pass; the editor web check needs a bounded 3 GiB Node heap on this
host. RockDB's 85 contract tests in `packages/contracts/test` pass as well.

Platform `2acbb9b079ca645bd7b4582166bd20e55e5a8391` is live as
`169.254.74.1:5055/topomare/rx-core-20261105-platform-api@sha256:691e53490b58177ad277546a793d71504990387b9c12e411e5ae6e7af9c3f6ef`.
Container `e0237eb09c817f7fc3ccce8234d8c3153da5f49dacda4a2446eba7c31dd1258d`
passed readiness and private producer boundaries at 2026-11-06 03:35 UTC.
A 2,279-byte encoded query passes parsing and correctly denies an invalid
session. Both authorization transports retain the exact query in their decision
binding, with a 16 KiB bound. The owner pins Platform's authorization package
1.0.1. Twenty-eight authorization and 96 route-boundary tests pass. Grants,
credentials and schema are unchanged; the image-only rollback and deployment
receipts are `platform-editor-query-final-*` in the retained release directory.
The application authority switch remains pending.

### Owner place, map and detail reads prepared, 2026-11-06

Shared 1.10.0 adds the connected editor place/detail projection alongside the
inventory. It retains the canonical record, opaque IDs and saved aliases,
nested regions, unlocated places, SCOUTED/ARCHIVED stages, source uncertainty,
and direct characteristic provenance. Map pages filter before limiting and
retain complete ancestry; continuations bind the exact authorized snapshot.
No native table is queried as a fallback when the owner denies or is unavailable.
The existing Rockdev map, children, tree and detail routes forward the original
credential to the owner when configured. Historical offline codecs remain
readable; the active UI accepts the shared projection. One shared map hierarchy
implementation now serves both applications, including antimeridian viewports.
The UI resolves a saved alias to its returned canonical identity before commands.

The owner build, 400 unit tests and both browser parity fixtures pass (52 tests
require their separate database environment). Editor HTTP, map hierarchy and
web type checks pass; its full web suite found a missing translation and an old
inverted-bounds fixture, corrected with explicit antimeridian coverage. These
reads are prepared, not active authority. Structural commands, specialist
synchronization, fresh backfill and live cross-application verification remain
required before the application ownership switch.

Rockdev `1dd7330b` and RockDB `96bfda1` now pin immutable 1.10.0,
SHA-256 `62daa8d6375d648511cf10b7d64751b250eb72ecb34b0c4280b227a46be62cf6`.
Both application API/web typechecks pass. The editor web suite passed 921 tests
before the two fixture/translation corrections; all 22 affected regression
checks and ten final HTTP/UI checks then passed. RockDB's 85 contract tests pass.
Application images and authority activation still await the remaining write paths.

### Current characteristic applicability unified, 2026-11-06

The current owner registry uses canonical kinds, including LOW_CLIFF for tide
dependence and APPROACH for walking ratings. Field edits, whole-record edits,
creation and source contributions share that applicability check. Ingestion
consumes its generated definitions and source-kind aliases, so a low-cliff tide
claim no longer disagrees with the editor. The historical signed v1 registry
and hash are unchanged; withdrawals of historical claims remain possible.
Thirty-three owner tests and ten registry/browse checks pass. Rockingest
`bc785c5e` passes all seven generated-claim tests in an isolated container using
the qualified engine runtime. That ingestion follow-up is committed but not
activated; the running engine remains `5ddaef98` until the next qualified release.

### Owner grouping and structural commands prepared, 2026-11-06

Shared 1.11.0 adds atomic place creation, positioning, stage, boundary, radius
and parent commands. The owner retains the submitted command and reason, checks
saved revisions, and groups physical places in its own PostGIS transaction.
Human geometry and explicit membership remain pinned. Stated source containers
keep their identities and geometry; later source assertions supersede generated
display values while human corrections remain above both. Advanced and busted
physical decisions retain independent development observations with their actual
uncertainty, including bounded approximate positions suitable for area learning.

Schema 8 imports the actual grouping distances with the checked snapshot.
Administrator previews bind the complete current place and access state; apply
rejects a stale preview and is replayable. Group merges retain names and redirect
unambiguous saved aliases. Splits preserve parking links and derive a complete
approach per sector using the same segments. Those approaches follow later edits
to their origin, preserve independent corrections, and coalesce identical derived
copies on a later merge. Generated boundaries never become training observations.

The full unit run passes 416 tests, both browser fixtures pass, and follow-up
resolution, authorization and command checks pass. The PostgreSQL qualification
checks 37 transactions, including policy preview/apply, aliases, source withdrawal,
access scope and command replay. Rockdev's existing place and grouping controls
are being connected to these commands. This is still preparation: specialist
Mergin/Drawpile synchronization, remaining compatibility transports, a fresh
backfill and live cross-application acceptance must precede authority activation.

Core image 1.11.0 from `e540cdf7e53311e096dc4155cf9f0d6ced9a85cd` is now
healthy in private production, at digest
`sha256:06c0f39e027862920152a1283c5ffb395e6fcd3591bdb8697c04ddd2d6d87699`.
Container `644da19b4a0d586d8439bd5e99808ead121d4740c05c2e917adeb0892335ad33`
uses schema 8. The initial startup exposed a missing PostGIS search path in the
restricted runtime login. The protected `public` extension schema is now in its
path; the role still cannot create schema objects, import snapshots, or rewrite
history. Readiness, geography calculations, empty replica and all negative
credential checks pass using that actual login. Its configuration is recorded in
`ops/climbing/runtime-grants.sql`. The activation receipt is
`/var/lib/topomare/releases/rx-core-20261105/climbing-1.11.0-live.json`; the prior
private environment and database dump are retained there until 2026-12-06.
The database remains empty and neither application's authority has switched.

### Authority activated and mandatory hierarchy verified, 2026-11-06

Core schema 8 is live from `9c2593f9a9c5005b46745a76ba4082ce6dbe2118`,
image `sha256:bd67b3568b5e8381db66ab8e6bfc8872ef47c870181243fc894820266c03f5e9`.
Rockdev `0aa9dbcb62a1c9ce94f4478118ffe96489bbfd88` and RockDB
`4a012c4cb2b42fd268d12d37ca42e6e244021b5a` are active with the same immutable
shared 1.12.0 artifact, SHA-256
`07d984caf421039a6e091193f42b215ff13809b40f71bfc576818ce01c4d8a52`.
Rockdev migrations 362–365 and RockDB migrations 046–047 are installed. Fourteen
Rockdev tables reject legacy canonical writes once owner configuration is active.
The activated application images, previous configurations and receipts live at
`/var/lib/topomare/releases/rx-core-20261105/authority-1.12.0` on strongsidecar.

The final frozen exports retain 17,115 Rockdev rows and 138,683 RockDB rows.
Snapshot `64cddac4-3218-48e8-8ab3-e6870a5c1462`, SHA-256
`85f22d11a54cf88c90835d925cebc5883a65a90f035cfd58fc100e2271d1f16c`, installed
4,890 records, 15,863 aliases, all 155,798 originals and 105,441 immutable source
revisions. Operator-only follow-ups handle the measured export size and current
source/access facts ahead of the legacy asynchronous tree. Original claim bytes
and source provenance are preserved.

The live audit found zero incomplete hierarchies among 1,140 physical records.
Both app caches reached owner sequence 4,890 and were ready and current. All
seven activated containers were running, with every configured health check
healthy. Anonymous data requests returned 401. Fresh machine-monitor browser
reads passed shared lists and details in both apps; three existing boulders had
identical IDs, names and parents and complete region/area/sector ancestry.
One earlier 3D configuration request returned 503; independent provider checks
and three subsequent authenticated requests succeeded. This was not classified
as a persistent failure or hidden from the retained browser evidence.

At the follow-up audit at 11:45 UTC, production ingestion had already added 57
source revisions. The owner held 4,917 records and 15,910 aliases, and both app
caches had advanced together to sequence 5,060. The physical-record audit still
found zero incomplete hierarchies. This confirms live source deliveries and
consumer refresh beyond the installed snapshot.

Post-activation verification passed 427 unit tests, typecheck, both shared
desktop/mobile browser fixtures and 41 PostgreSQL integration checks. The latter
include orphan rejection with no record or receipt committed, rollback of an
invalid reparenting batch, atomic grouping of a located creation, and unlocated
source leads with complete organizational ancestry and no fabricated evidence.
Withdrawal also archives their empty generated context. Test fixtures now use
complete ancestry and realistic public/member visibility; search areas are
explicitly excluded from boulder parent choices.

Remaining integration work: specialist Mergin, Drawpile, photo/topo and some
offline writes still use native record paths and can receive the intentional
write-fence error. Source-topo imports retain their pending rows and retry;
the observed photo-numbering trigger is fenced. Older proposal/approved-V1
transports and ROCKINGEST/CATALOG media providers still need owner adapters.
This release does not claim complete end-to-end specialist acceptance. Precise
object and bounded approximate-area learning remain supported; mandatory
organizational ancestry never supplies training observations by itself.

Recovery exports, database backups and previous private configuration are owned
by the climbing cutover under the release path above, retained until
2026-12-06T00:00:00Z. Immutable image/artifact metadata, deployment receipts and
sanitized qualification evidence are service release history and remain until
the corresponding release is retired. Working repositories under
`/home/sidecar/place-facts-20261103` remain the task's unpublished source and must
be retained until the commits are integrated or explicitly retired.

Task build/test stages, the task BuildKit builder and its exact cache volume, and
both disposable PostgreSQL containers are removed after qualification. Their
cleanup receipt and relocated image metadata, executed procedures and rehearsal
recovery evidence are under the service release directory above. Local private
qualification evidence remains at `/home/sidecar/.cache/rx-cutover-20261105`,
owned by this cutover until the corresponding release is retired; its `exports`
subdirectory follows the 2026-12-06 recovery expiry. Exact retained paths and
removal conditions are recorded in `resource-retention.json` there.

### Imports stand to the editor's rules, 2026-11-07

Decision (user, 2026-11-07 evening): an import follows exactly the rules a Rockdev
creation follows. A problem is owned by a boulder and carries a description or a
topo; a boulder owns problems and is owned by a sector; a sector owns boulders, the
parking that serves it and the approaches from that parking to its border, and is
owned by an area; areas are owned by regions. Problems and boulders are the minimum
an import must bring; the owner creates the levels above when a source states none.
No child is larger than its parent, sectors or areas of different parentage never
cover the same ground, and no parking stands inside a sector. Geographic placement
is paramount: what the pipeline cannot place it leaves unplaced rather than drawn
somewhere, because LiDAR learning runs against imports.

`services/climbing-api/src/import-policy.ts` judges the complete planned graph on
every source projection (`planSourceProjection` queues its claims, evaluates the
policy, then commits). A record that falls short of the minimum is held back as a
private draft: its import claims are capped to `PRIVATE`, so only editors see it,
and the reason is recorded. Holding findings: `problem_without_boulder`,
`problem_without_description_or_topo`, `boulder_without_problems`,
`sector_without_boulders`, `container_without_content`, `parking_inside_sector`.
Reported but not holding: `boulder_unplaced`, `boulder_sketch_position`,
`sector_without_parking`, `sector_without_approach`, `sector_overlaps_foreign_sector`,
`approach_without_path`, `approach_without_parking`, `parking_unplaced`. A person's
own records are never held or reported, and count as content for the imported
container they sit in; a person's visibility correction on a held record stands,
because corrections resolve over contributions. Ground rules are judged on
positions the source fixes (PRECISE or APPROXIMATE), never on SKETCH arrangements:
a sector's ground is the outline around its fixed boulders (`outlineAround`, 25 m),
a parking inside any sector's ground is held, and two sectors of different areas
whose grounds overlap are reported (siblings are already kept apart by the display).

Findings live in `climbing.import_findings` (schema 11), recomputed inside the same
transaction as the records they describe; only the difference is written, so a
finding that persists keeps the time it was first noted (`notedAt`). The structural
and projection reference tables are refreshed by triggers only when a record is
inserted or one of the paths they read changes (schema 12), not on revision-only
updates. Editors read them at
`GET /v1/climbing/editor/import-findings` (`code`, `sourceId`, `limit`), the ingest
producer reads its own at `GET /v1/climbing/sources/:sourceId/import-findings`, and
`operator.js import-findings` prints the counts by reason and by source. Replaying
the projection after a rule change is `repair-source-integrity`, as before.

Calculated container positions are not evidence. The producer's sketch
georeference (`source-sketch-georeference-v1`) works a sector's or area's marker
and extent out from its boulders; `sourceSubjectPlace` and its SQL twin now ignore
such facts for containers, so a marker or outline can never outlive the boulders
it came from (five live sectors still showed hulls of withdrawn points). The owner
derives container markers and outlines from members, as it already did when any
member was placed. Boulders keep their own calculated positions.

On the producer side (Rockingest `place_positions`), a sketch position less sure
than `PLACEABLE_METRES` (500 m) is no longer delivered, positions already delivered
beyond it are withdrawn (`retract_unplaceable`, note `UNPLACEABLE`), calculated
sector and area positions are withdrawn once none of their boulders is placed
(`STALE_CONTAINER`), and container observations carry no extent. This supersedes
the morning's sketch-tier decision only for fits anchored on a geocoded locality or
a lone landmark (1–3 km, 25–31 km for the tiled Urso guide placed in Covilhã);
sketch arrangements anchored on the sector's own located position stay as SKETCH.

Follow-up, same evening (1.13.11):

- Displayed outlines partition the ground among all containers of a kind, not only
  siblings (`sector-outlines.ts`: the Voronoi family is the kind), and each child is
  still clipped to its parent, so sectors or areas of different parentage never
  overlap and no child is larger than its parent. Member moves invalidate every
  measured container of that kind.
- Access a source states but does not place is completed over the mapped way
  network (`access-completion.ts`, run inside `planSourceProjection` when the network
  is configured): a parking the source names without coordinates is put on the
  nearest drivable road (residential, service, unclassified, tertiary, secondary,
  living street) within 2 km of its sector's fixed ground, marked `generated` and
  APPROXIMATE (150 m) and reported as `parking_placed_by_owner`; an approach the
  source describes without a line is walked from that parking over the network to
  the way nearest the sector (600 m) and finished at the sector's border, as one
  generated PATH_SEGMENT (plain line, no sections), reported as
  `approach_walked_by_owner`. Nothing is made for a sector whose source states no
  access. The projection holds the shards around such sectors
  (`accessCompletionAnchors`), so completion lands on the delivery after the access
  record first exists, and `repair-source-access` applies it to retained records. The
  API keeps the network budgets small (64 MiB per run and cache, 15 s of fetching) so
  a delivery never waits long; the operator's replay runs with
  `CLIMBING_APPROACH_NETWORK_RUN_MIB`, `_CACHE_MIB` and `_FETCH_SECONDS` widened
  (512 MiB, 300 s), since the first live replay left 121 sectors beyond the budget.
- An imported approach that does not start at its parking pin (≥ 1 m away) is joined
  to it by a parking connection (`connectParkings`, with or without the network): a
  generated PATH_SEGMENT "Parking connection" placed first in the approach, holding
  one Free section classified `OFF_PATH` with the `parking-attachment` source, the
  same shape Rockdev's editor makes when a parking is attached to a drawn path. It is
  drawn dotted as "Parking connection · internal route not mapped", never as a trail.
- A parking one source states for several sectors (a `served_by_parking` on each,
  or an approach's parking) is one PARKING serving all of them: parkings of one
  source are keyed by their normalized name, `where` and printed point
  (`sourceParkingKey`). The record keeps the identity of the first sector's earlier
  statement; the duplicates the per-statement keys made are withdrawn on replay.
  Same-named parkings at different points or places stay separate.
- `operator.js reset-corrections <uuid> <field> <id,...>` is the editor's reset run by
  the owner, used once for the four Penoita sectors whose hull outlines survived in
  migration-written spatial corrections.
- Whereabouts (user, 2026-11-08, revised the same day: "still draw the boulders
  inside the sector; use a sector, not a search area; keep them visual only, saying
  the real position is wrong"): a sketch anchored rougher than 500 m but within 5 km
  keeps its boulders' sketch positions (precision SKETCH, uncertainty the anchor's
  doubt, arranged as drawn around the anchor) and the engine delivers the sector's
  *whereabouts* as an `area_reference` observation marked `whereabouts_only`. The
  owner projects that onto the sector itself: point at the anchor, a circular
  footprint the size of the doubt, precision SKETCH, no establishment evidence, no
  generated search area. The policy reports `sector_whereabouts_only` while no
  boulder of the sector has a precise or approximate position. On the shared map the
  sector is the dashed sketch outline and its boulders carry the grey sketch ring;
  the legend and the place panels say the real position is not known. Nothing of it
  enters learning: object learning needs PRECISE positions and area bags refuse
  SKETCH (`POSITION_SKETCH`). Positions anchored beyond 5 km are still withdrawn
  (`UNPLACEABLE`) and the boulders listed unplaced. The engine also tries the guide's own area name as a locality anchor
  and keeps the tighter of that and the places the page names (Covilhã, 25 km,
  versus "Pedra do Urso", 1 km).
- On the producer side, `problem_homes` (Rockingest) reads the page that lists a
  problem filed under a sector or area once more, asking only which of the boulders
  that page shows holds it; the answer is a parent relation delivered like the
  engine's other readings, and the owner's parent rule puts the problem on its boulder.

## Every boulder lies inside its sector; rough ones drawn provisionally near their anchor — 2026-11-08 (1.13.22)

A guide groups boulders into a sector because they stand together. A boulder its guide
puts in a sector is therefore inside that sector's outline, and a position that says it
stands far away is a bad reading, not the boulder's whereabouts. This replaces the
straggler rule of 1.13.17 (`SECTOR_JOIN_METRES`) and the trusted-position filter of
1.13.16 (`TRUSTED_POSITION_METRES`), which hid such boulders outside their sector:

- A rough position (SKETCH, or stated uncertainty above `ROUGH_POSITION_METRES` = 100 m)
  is drawn provisionally near its place's anchor: the place's really located boulders,
  else the place's own stated anchor, else the middle of its rough boulders. The rough
  boulders keep their sketched arrangement, shrunk round the anchor until the farthest is
  within `PROVISIONAL_REACH_METRES` (60 m) of the anchor's spread. They stay on the map,
  marked SKETCH (not the real position). The record's evidence keeps the calculation.
- Every located boulder shapes its sector, which joins all its groups by strips. Where a
  neighbour's partition still cuts a piece holding one of its boulders, the piece is
  kept; only empty pieces are dropped.
- `boulder_position_contradicts_sector` (import finding, not holding) raises the
  nonsense instead of hiding it: a stated position more than `CONTRADICTION_METRES`
  (50 m) from every boulder of its sector and nearer another sector's, or a calculation
  more than 100 m beyond its anchor's reach.
- `refresh-sector-outlines` algorithm 5 also republishes rough boulders, and a change to
  a place's outline bumps its rough boulders, since their drawn position follows it.

## Printed coordinates shape sectors; archived places never stretch an outline — 2026-11-08 (1.13.21)

Two corrections to the rules below.

- A boulder position with no stated uncertainty now shapes its sector like any well
  located one. Most such positions are coordinates the guide prints (Graciosa, Twilight
  and Mito itself stood outside Mito); 1.13.16 had treated them as rough guesses. SKETCH
  positions and positions with a stated uncertainty above `TRUSTED_POSITION_METRES` still
  do not shape. A far printed straggler is still left out by `SECTOR_JOIN_METRES`.
- The editor reads places with archived ones included. That scope used to shape outlines
  from archived boulders and old archived sectors too, so Rockdev's detail view drew
  stretched areas (Malveira 2.2 km² instead of 0.26 km²) that RockDB and Rockdev's own map
  never showed. A place in use now has the same outline and marker in every scope; only a
  place whose members are all archived takes its outline from them, so the editor can
  still find it. `refresh-sector-outlines` algorithm 4 republishes the changed outlines.

## Sector outlines follow their boulders, in one piece — 2026-11-08 (1.13.16)

Imported sector outlines had stopped looking like their boulders and some came out
in several pieces (Satã - Satã, Peter Pan, Vivendas, Campo Base N). There were three
causes. Every located boulder shaped its sector, including sketch arrangements
placed kilometres off and rough guesses. A stored source polygon (an earlier
calculation of the sector, never a survey) was merged into a convex hull padded by
about 25 m. And the Voronoi partition cut sectors wherever another sector's cells
reached, even where no other outline stood. `sector-outlines.ts` now works as follows:

- The place a boulder stands in decides which of its boulders shape it: the well
  located ones (not SKETCH, uncertainty ≤ `TRUSTED_POSITION_METRES` = 100 m) when it
  has any, otherwise all of them. Places above take what their own places took.
- An imported container (non-empty `sources`) with located members ignores its stored
  polygon. A polygon only stands for a place nobody located, or one a person made.
- A sector's ground is the Delaunay triangles between near neighbours (edges up to
  `SECTOR_SPAN_METRES` = 60 m, or three times the median spacing), plus
  `SECTOR_MARGIN_METRES` (15 m) round every boulder. A group standing apart is joined
  to the group holding most boulders by a narrow strip, so the sector follows its
  boulders and is always one piece. A straggler group further than
  `SECTOR_JOIN_METRES` (150 m) is not joined (1.13.17): it keeps its marker but
  would otherwise run a long strip across other places, as Campo Base N's lone
  sketch boulder did beside Satã - Satã. Areas and regions keep the padded convex
  hull of what they contain.
- Only ground two outlines both cover is shared out by the member Voronoi cells.
  Places with located boulders share overlaps among themselves; a place nobody
  located keeps only ground none of them claims.
- Where the partition or the parent clip still splits a place, it keeps the piece
  that holds most of its boulders, then the largest. Slivers from face assembly are
  dropped, while date-line halves are kept.

Measured on the live data (members view): multi-part sectors went from 8 to 0, and
the mean sector outline from 41 448 m² to 3 636 m². Eight well located boulders now
stand outside their sector: stragglers further than 150 m from its main group, or
where their sector and a neighbour's interleave (three western Pico boulders 400 m
from the rest, past Vietcong's, and one Baixa Tensão boulder 8 m from a Parque de
Merendas one). `refresh-sector-outlines` is
algorithm 3.

## Sector outline containment — deployed 2026-11-06

The climbing API now derives each displayed sector outline from its retained
boundary and the known positions of its authorized boulders and low cliffs,
including approximate positions and members of nested sectors. A sufficient
existing boundary is preserved; otherwise a buffered envelope contains the
boundary and every member position. This deployed implementation can produce
overlapping sector outlines; the missing neighbour adjustment is an outstanding
regression against the previously accepted plan, not an accepted final rule.
Unlocated members remain unlocated. Source polygons, coordinate accuracy,
corrections and training observations remain unchanged in the owner state.
Permission filtering happens before outline calculation, so hidden member
positions do not enlarge another audience's derived outline.

Changes to a located member's position, membership, visibility or archived state
invalidate its affected sector revisions in the ordinary owner change feed.
The owner projection supplies record/detail reads, explorer views and Rockdev's
replica. An owner-only, replayable release operation refreshed all 442 retained
sector revisions after activation; both app caches reached sequence 5,536.
The applications continue using the same shared 1.12.0 artifact and schema 8.

Source `eeb297aa4aa95109b495eee02dcda4e4d000c04d` was activated at 12:20 UTC as
`169.254.74.1:5055/topomare/rx-sector-outline-20261106-climbing-api@sha256:e4cc10538dfe3f92be43374e6c918b7d9a9afcafd4fabbdaad2a627489f77003`.
The production audit found zero outside positions among all 913 located, active
physical records. For Penoita / Parque de Merendas, 18 of 19 located boulders
were outside the former source polygon; all 19 are inside the displayed outline
now. Fresh machine-browser reads verified identical owner, editor and viewer
outlines and all 19 member positions. Typecheck, 427 unit tests, both shared
browser fixtures and 45 PostgreSQL checks passed. The latter cover approximate
and hidden positions, moves, reparenting, nested sectors, archival, date-line
crossing and replayable cache refresh without changing retained evidence.

One earlier browser run recorded an orthophoto 503 from a Platform authorization
provider timeout and browser errors. Its outline checks passed; the final fresh
run passed all checks without errors. Earlier test-query failures are retained
with their diagnosis: parent selection requires TREE mode, whereas the test
initially requested every boulder in FLAT mode.

Release receipts, qualification evidence and the exact cleanup receipt are owned
by Rockexplorer at `/var/lib/topomare/releases/rx-sector-outline-20261106` on
strongsidecar and retained until release retirement. The prior runtime
configuration and sector-state snapshot there expire on 2026-12-06. Local
qualification evidence is at `/home/sidecar/.cache/rx-sector-outline-20261106`,
with exact retained resources and removal conditions in `resource-retention.json`.

## Live ownership and remaining field sync — 7 November 2026

The canonical authority switch is live. Rockexplorer owns identity, hierarchy,
source evidence, lifecycle, access, corrections, media references, presentation
and learning eligibility. Rockdev edits those records; RockDB views them.
Rockingest contributes evidence and retains extraction and review provenance.
Native Drawpile, Mergin and media services retain their artifacts and receipts.

Both applications use the identical immutable `1.13.4` artifact
`rockexplorer-1.13.4-69b90067b006e8e3.tgz` (SHA-256
`69b90067b006e8e3e929e71ac62834e3ace834f5e5fe94c090f5541e9ab22a91`).
The owner service is `44f278ab`, schema 10; Rockdev application images are
`bc58bc24`, and RockDB is `21101a66`, schema 47. Native migrations through 379
and Platform shared-search authorization are live. The final Rockdev release is
`rx-native-capacity-20261107-rockdev`, signed digest
`8d6808fb773e0820dd7433b45ab25d3406135a4e72292e2be93ee546b55f9abb`.

Completed live checks:

- Strict region → area → sector → physical-place ancestry, including archived
  records; invalid parents and orphan boulders are rejected. Mito's nested sectors
  now belong to their existing area. A complete replica comparison matches all
  5,407 owner records in each application.
- Fixed geographic pins, recursively contained parent/child display outlines,
  and no positive-area sibling overlap. Both audience scopes passed the complete
  geometry audit. Penoita Parque de Merendas has 19 located boulders; the same
  outline in both applications contains every one.
- The seven mixed-visibility memberships and 93 access records are restored from
  retained originals. Canonical approach, parking, sharing and privacy writes
  pass live tests, including immediate cross-application reads, stale-write
  rejection and idempotent retries. Test records were archived afterward.
- Native photos and topos use canonical owner IDs. Viewer image bytes match their
  retained hashes and decode in the browser. Owner-only upload, replacement,
  source-topo import, render promotion and original-credential offline editing
  passed isolated PostgreSQL qualification under the actual service roles.
- Mito's one-page source is complete and ready for review with 224 facts. Its
  printed coordinate anchors the placement, with 1,000 m uncertainty retained
  for the sketch. Processing is enabled. The sources page loads and refreshes.
- LiDAR eligibility includes independent advanced source/development evidence:
  265 precise object examples and 852 bounded area examples, of which 587 have
  area support without a precise object location. Approximate evidence is not
  relabelled as exact boulder coordinates.

Rockingest `fc578246` stops a maintenance loop that revived a replaced sketch
position before retracting it again. The regression failed before the fix;
52 related tests and the immutable-image regression pass. The release is live;
all 3,199 retained deliveries are delivered, with no new revisions or field
projection jobs from the affected source after activation. Earlier extraction,
coordinate and review-readiness repairs remain included.

All 396 source-topo imports are applied, with none pending or failed. Drawpile
had exhausted both its file descriptors and its 512 retained-session allowance.
The deployed server uses a persistent 65,536 file limit and an admin HTTP poll
loop that supports high descriptors; the retained-session allowance is 1,024.
Five exhausted provisions and nine dependent layer commands subsequently
succeeded. Recovery grants preserve the original attempt policy, failure events
and native receipts; each distinct verified repair permits one extra attempt.
The final audit also confirms that the native services are healthy.

POI search passes in both applications on desktop and mobile, in map and list
views, with matching provider identities and result order. The shared search
surface keeps the first geographic result visible after loading. Normal-page
offline export passes complete schema and snapshot-hash validation (2,451 places,
972 native problems and 10 approaches in the checked snapshot); the measured
browser export took about 69 seconds. Workspace assembly avoids revalidating
intermediate versions and exports merged identities once. Native migration 376
removes duplicated problem numbers from the retained native view. Migration 375
treats a stale owner replica as a retryable dependency and permits recovery of
migrated native references.

The Mergin publisher applies the upgraded GeoPackage schema and retains its
snapshots and marker receipts. Its native schema and foreign keys pass read-only
verification. At 01:18 UTC it had verified 3,116 publications, with 54,343 pending
or publishing (including six retry errors) and one historical failed publication.
The backlog is advancing, but this is not completed field sync. The historical
field-v5 echo cursor remains at version 92: retained markers can be attributed
to a later project version instead of their original publication version. That
receipt discrepancy remains unresolved and requires an append-only correction;
the cursor and original receipts have not been bypassed or rewritten. Retired
direct field writers and Catalog publication gates remain disabled.

Release, recovery and acceptance evidence is retained on strongsidecar under
`/var/lib/topomare/releases/rx-ownership-completion-20261106`. Recovery backups
expire on 2026-12-06; deployment artifacts and receipts remain until the release
is retired. Exact cleanup receipts there record removal of both task builders,
their cache volumes, the disposable PostgreSQL container and staging directories.
The independent read-only monitor remains owned by the existing monitoring
service. The retained Rockingest review-readiness recovery dump is
`/srv/topomare-data/rockingest-migration-backups/5fd11eb23650f41f3fb4915ed931d02cb50e2f89-review-readiness.dump`;
it shares the 2026-12-06 recovery-backup expiry.

Historical basis for fixed pins and neighbour-adjusted outlines: Claude session
`45cf2af2-d8eb-4d31-9fd8-7ced30b442d4`, Nov 5 14:03 UTC user request for malleable
sector/area borders; 14:04 proposal assigning overlapping ground to neighbouring
sectors' nearest boulders without changing membership; 14:07 user agreement.
At 15:03 the user reported sector containers that “actually shift locations,
also undesireable”; the 15:29 saved handoff explicitly says “confirm markers stop
shifting.” The original pin report arrived mid-turn and is retained in queue
operations/API request text as well as Claude's history, not a standalone user
turn. No earlier separate requirement for global region non-overlap was found.

### Access beside its sector and imported approaches on existing trails, 2026-11-07

An approach leads from one parking (`parkingId`) to one sector (`sectorId`);
parking serves many sectors (`sectorIds`). Neither lives inside a sector any
more: `PARENT_KINDS` allows only REGION or AREA as their parent, and the graph
check rejects a SECTOR parent for APPROACH and PARKING. The editor's access
commands, the owner regrouper, the legacy conversion and source imports all place
them under the sector's nearest area or region (`accessParentId` in
`src/climbing/model.ts`). REPARENT onto a sector now changes the sector an
approach serves (or adds a sector to a parking) and puts it beside that sector;
REPARENT onto an area or region only moves it. Explorer `within` and the editor
browse filters still treat access as belonging to the sector it serves.

Explorer page `within` also takes an administrative area by the identity the map
gives it: `country:PT` or `region:nuts:PT1A` (`src/climbing/explorer-districts.ts`).
Membership is the map's own (`locateAdministrativeAreas`: the outline, then the
coastal reach). A climb without a point is placed by its nearest placed ancestor.
Snapshots and exports take records only.

Imported approach lines (`approach_route` claims with a linked-map `line`) now
follow existing trails the way the editor's Follow paths flow does
(`services/climbing-api/src/approach-snap.ts`): where the line runs within the
default snap radius (10 m) along an editor-authored PATH_SEGMENT for the
segment's whole length and in its direction, the approach references that
segment in `segmentIds`; only the trail-less stretches become new segments,
joined to the followed segment's exact endpoints. Segments made by any source
import are never followed by another import, so replays converge. The
trail-less stretches are then routed over the OSM approach network with the
editor's own rules (see the next section); until that network is configured for
the owner they stay free lines.

One-off repair for records created before the rule, run after deploying the
owner and before any further write (until it runs, graph validation rejects
every write while a SECTOR-parented access record exists):

```
node services/climbing-api/dist/operator.js repair-access-parents <uuid>            # preview: moves + planSha256
node services/climbing-api/dist/operator.js repair-access-parents <uuid> <planSha256> # apply
node services/climbing-api/dist/operator.js repair-source-access <uuid>              # preview replay of imported access
node services/climbing-api/dist/operator.js repair-source-access <uuid> <planSha256>  # apply: parents + trail reuse
```

`CLIMBING_DATABASE_URL_FILE` must point at the owner's private connection file.
The first command moves every APPROACH/PARKING parented by a sector to that
sector's area or region, keeping the sector link (the parking gains the sector
in `sectorIds`), and keeps current access component bases current. The second
replays retained source access facts so imported approaches and parking take
the new parent and imported lines reuse existing trails. Rockdev must run a
Rockexplorer release with this model before the repair: its API parses owner
records with `ClimbingRecordSchema`, and the previous schema rejected an
approach whose parent is not its sector.

### Imported approaches follow the OSM network like drawn ones, 2026-11-07

One pathfinding for every author. The editor's Follow paths code moved from
Rockdev contracts into the shared package as `src/climbing/approach-pathfinding.ts`
(`@topomare/rockexplorer/climbing/approach-pathfinding`; Rockdev's
`packages/contracts/src/approach-pathfinding.ts` re-exports it). Besides
`snapApproach`, `nearestApproachEdge`, `prepareApproachNetwork` and
`approachEdgeFragment` it now holds the drawing rules the Rockdev worker applied
on its own, so the editor and the owner's imports cannot drift:

- `SNAP_TO_PATH_METRES = 8`: an automatic point snaps to a mapped path only when
  the nearest edge is within `min(8, radius)` metres (`projectApproachAnchors`,
  `classifyApproachAnchors`); an explicit SNAP/NEW choice wins. The radius is the
  author's snap radius, `DEFAULT_APPROACH_SNAP_RADIUS_METRES = 10` for imports and
  for an editor without a preference.
- `routeApproachAnchors`: consecutive snapped points are routed as one Follow
  section over the pinned release (`followApproachAnchors` = `snapApproach` plus
  the stored limits: 128 anchors, 16,384 coordinates, 8,192 steps per section);
  every other point is kept as drawn in a Free section; a single snapped point
  between new-trail points is new trail; at most 128 sections. A run longer than
  128 points is split into chained Follow sections sharing the point where the
  drawing is closest to the path. With `onFailure:'THROW'` (the editor) a failing
  point is reported by its index in the whole drawing; with `'FREE'` (imports,
  which nobody is watching) the leg into a point the network cannot connect or
  cover stays as drawn and the rest is still routed.
- `routeApproachLine`: the whole rule for a drawn or imported line, used by the
  owner.

The owner (`services/climbing-api`) reads the network from the geography service
through `approach-network-client.ts`: the same `network.current`,
`network.manifest` and `network.shard` RPC Rockdev's API uses, manifest and shard
digests verified, cached per process (4 manifests, 64 MiB of shard bytes, 4
prepared selections; one projection run holds at most 64 MiB of shards and
spends at most 15 s fetching, each call bounded to 10 s, so a delivery holding
the owner's write lock never waits long for trails; lines beyond either budget
are reported and stay free until the next replay finds their shards cached).
`SourceProjector.project` and `repair-source-access` fetch the shards for every
retained `approach_route` line (`importedApproachLines`) before planning; the plan
itself stays synchronous and deterministic for a release. `sourceAccessContributions`
first reuses authored PATH_SEGMENTs as before, then routes each new stretch with
`routeApproachLine`; a stretch that follows a mapped path is stored as the editor
stores a drawn segment: `pathSections` (FOLLOW sections bound to
`{releaseId, manifestSha256}` with their anchors, steps, connectors and radius;
FREE sections elsewhere) and `line` = the joined section coordinates. A stretch
with nothing within the radius keeps the plain line, so existing records do not
churn. Imported FREE sections carry no authored path metadata (the import has no
path facts); the editor adds its own when it edits them.

Configuration (both or neither; the owner reports
`climbing-approach-network-unconfigured` once and keeps the authored-trail-only
behaviour without them):

- `CLIMBING_GEOGRAPHY_ORIGIN`: the geography service's private HTTPS origin, as
  Rockdev's `ROCKEXPLORER_PROVIDER_ORIGIN`.
- `CLIMBING_GEOGRAPHY_TOKEN_FILE`: a private file (mode 0600) holding the owner's
  own bearer token, 43–256 URL-safe characters. The geography service must list
  its SHA-256 under the new provider client `climbing` with permission `read`
  only (`services/geography-api/src/provider-auth.ts`, file
  `ROCKEXPLORER_PROVIDER_CREDENTIALS_FILE`); the token must differ from every
  other provider credential.

Operator (same environment as the API, plus `CLIMBING_DATABASE_URL_FILE`):

```
node services/climbing-api/dist/operator.js repair-source-access <uuid>              # preview: changes, planSha256, network binding used
node services/climbing-api/dist/operator.js repair-source-access <uuid> <planSha256>  # apply: parents, trail reuse and OSM routing
```

The preview response names the network release the plan was made against;
apply refuses when the snapshot (facts, records or release) changed in between.
When the geography service publishes a new release, the next source delivery or
repair re-snaps imported lines onto it, since the plan is recomputed from the
retained facts each time.

## Refusals name their rule; slower API healthcheck — 2026-11-09 (1.13.23)

A 409 reply now carries the conflict's message beside its code (`{error, message}`), so a producer whose delivery is refused can see which hierarchy or identity rule fired. The API healthcheck runs every 30 s instead of 10 s (2 retries, 75 s start period probed every 5 s), with the same time to unhealthy.

## Relationship refusals name the holder — 2026-11-09 (1.13.24)

"Missing or invalid climbing relationship: <id>" now also says which record holds the reference, through which field, the kind it needs and the kind it found, so a refused delivery can be traced to the record that breaks the hierarchy.

## A folded sector no longer decides its area's kind — 2026-11-09 (1.13.25)

When a source folds a sector into its same-named area, the sector's subject keeps its key (so its withdrawal lands) but aliases to the area. Before, that fully withdrawn subject still told the import plan the record was a SECTOR, so parkings and approaches of the source took the area as their sector and the owner refused the delivery (Monte Rodel, "PARKING … sectorIds needs SECTOR, found AREA"). A subject the source has withdrawn entirely no longer says what kind the record it aliases to is.

## Faster source deliveries — 2026-11-09 (1.13.26)

Each delivery re-plans every source under the climbing write lock. The plan asked, for every source subject, whether another source had already placed its sector by scanning all records; that is now one pass per plan. On the 11-09 production graph (30,234 facts, 5,638 records) the plan takes 3.5 s instead of 8.0 s locally (about 12–16 s → 6–7 s on the host), with byte-identical output. The approach network is already kept warm by the API (34–47 ms once its shards are cached), so it needed no change.

## Routes found once per network release — 2026-11-09 (1.13.27)

After 1.13.26 most of a delivery's plan was spent routing every source's access over the approach network again (nearest edges, shortest walks, preparing shard graphs), although a pinned network release and the same question always give the same answer. The API now keeps prepared shard graphs and the answers to route, connect and nearest questions for the process, keyed by release, selected shards and question (answers bounded to 64 MiB, least recently used dropped). Callers get their own copy.

## Sectors shaped like everything else — 2026-11-09 (1.13.28)

An imported sector used to hug its boulders: a 15 m disc round each, the triangles between near neighbours, and a 15 m strip to every group standing apart. Outlying groups came out as bulbs on narrow strips, unlike areas and regions. A sector is now drawn the way areas are: its boulders' convex hull with the 15 m sector margin. Where that hull would take in another place's boulder, the sector hugs its own boulders as before. Overlaps between sibling hulls are shared out by the same member cells as for areas, so sectors never merge or cover each other. Outline refresh algorithm 6 republishes containers and rough boulders.

## Merge with the topo preview fix — 2026-11-09 (1.13.29)

1.13.29 is 1.13.28 together with main's topo preview fix (PR #40, published there as 1.13.21: the retry stays under its message). The owner service is unchanged from 1.13.28.

## Every boulder grade reads as Font — 2026-11-09 (1.13.31)

User rule: every problem grade is a Font boulder grade with capital letters, even where the guide prints lower case (6a → 6A, 7b+ → 7B+, 6b/c → 6B/C, 7c/8a → 7C/8A, 6c/+ → 6C/+); otherwise it reads like French sport. V-scale converts to Font by the standard Hueco table (user, 11-09): VB 3, V0- 4-, V0 4, V0+ 4+, V1 5, V2 5+, V3 6A, V3/4 6A+, V4 6B, V4/5 6B+, V5 6C, V5/6 6C+, V6 7A, V7 7A+, V8 7B, V8/9 7B+, V9 7C, V10 7C+, V11 8A, V12 8A+, V13 8B, V14 8B+, V15 8C, V16 8C+, V17 9A. Roman numerals read as Font (III 3, III+ 3+, IV 4, IV+ 4+, V 5, V+ 5+). A trailing dot or degree sign is dropped; annotations stay as printed ("V1 CS" → "5 CS", "7A+/7A(drop-off)").

`normalizeGrade` (src/climbing/grade-normalize.ts) applies when the effective record is resolved (`resolveRecordState`, `newHumanRecord`) and in the legacy backfill. Contributions, corrections and Rockingest facts keep the printed grade. A value that is not a boulder grade (aid grades A0/A1, "6c/A1 (7a+/b)") stays exactly as printed, system included; an explicitly stated other system is left alone. Font grades are shown bare, as unspecified grades were. The owner operator command `refresh-grades` republishes stored records once (decision `release:font-grades-v1`), writing exactly what resolving each record gives. On the 11-09 owner database 1,619 of 1,681 graded records change and none is left unrecognised.

## Anchored sketches, named problems, steadier editor reads — 2026-11-09 (1.13.32)

- A problem a guide names (and usually grades) is published even without a description or topo; `problem_without_description_or_topo` is still reported but no longer holds it, its boulder or their containers as private drafts.
- A coordinate printed on a place's sheet that the source does not tie to anything in particular (role `unknown`, basis `printed_coordinates`) anchors a region, area or sector when nothing more specific does; a boulder is never placed by it. A place in the source tree with no located boulders is shown at the position its source states.
- Rough boulders: with located siblings the anchor is still their spread. A sector with none keeps the sketch's own layout (twice the median distance from its median point, plus 60 m); only boulders beyond that are pulled in, along their own bearing. The anchor of rough boulders alone is their geometric median, so one boulder thrown kilometres out cannot drag it.
- The explorer snapshot is built on its own connection; requests waiting for a shared build no longer hold one, so a burst of editor reads cannot drain the pool (11-09 10:56 "climbing_unavailable").
- Unexpected failures are logged with their class, PostgreSQL code, the start of the message and where they were thrown; the reply body is unchanged.
- Where a sector must still hug its boulders (its hull would take in another place's boulder), a group standing apart joins the main body by a lobe as wide as the group, not a 15 m strip, and the ground is closed by 25 m so no neck narrower than 50 m remains: one rounded piece (Vouzela, Baixa Tensão). Outline refresh algorithm 7.

## Less CPU for the editor map, steadier replays, approaches that meet their sector — 2026-11-09 (1.13.33)

- Every owner delivery invalidated the editor's explorer snapshot, and the next pan rebuilt it whole (6 s for the active view, 12 s with archived places). A snapshot is now still served for up to two minutes when only service deliveries changed the graph since it was built; a person's edit still shows at once.
- One editor places index per snapshot, and the serialized viewport pages (last 64 queries) and the 8 MB workspace it answers, are kept with it: panning or reopening the workspace no longer rebuilds or serializes again, and each body is serialized once instead of twice.
- Media synchronization backs off a failing provider (5 s doubling to 5 min) and logs why, instead of retrying every 5 s.
- `repair-source-integrity` previews without the write lock and applies when the changes are the ones reviewed (nothing left to do is success), so deliveries no longer force previews again or producer pauses.
- A displayed approach drops short snapping hooks and, when it stops short of its sector, is joined to the sector's current outline from where it comes nearest (gaps up to 150 m).

## Outline fingerprint once per change — 2026-11-09 (1.13.34)

The outline cache's fingerprint reads every container and boulder (about 165 ms of database time) and ran on every replica page and editor snapshot, often twice. Every record change writes a change row, so the fingerprint is now computed once per change sequence and scope and reused until the sequence moves.

## Grade chips and background work in the shared UI — 2026-11-09 (1.13.35)

- A grade is never shown as part of a problem's name: `GradeChip` puts it after the name as a small rounded chip (user, 11-09) in topo legends, place panels and the list views.
- `BackgroundWorkChip` shows what an application is running in its header: "Background · N running" with a dot, and "Held back while the apps are in use" while people use the apps (from the release after 1.13.37: "Held back so the apps stay responsive" only while the host actually caps the background lane, otherwise "Running at full speed" while work runs). Clicking opens the tasks grouped by activity (title, stage, progress, state chip, started-ago, link). It reads `GET /platform-api/v1/background-work?source=<rockdev|catalog>` (contract `topomare.background-work.v1`, mirrored here), polls every 30 s while the page is visible and every 10 s while open, never in hidden tabs, backs off on errors and hides on 401/403. Mount it in Rockdev's AppShell actions and RockDB's header actions.
- Applications vendoring this version also get 1.13.33's approach display: hooks dropped and approaches meeting their sector's current edge.

## Cheaper corrected positions, calmer health checks — 2026-11-09 (1.13.36)

- `GET /v1/climbing/sources/:id/corrected-positions` read every corrected record's whole change history on every producer call (about 15 ms per record, 0.4–0.9 s per call). When a record's corrected point was set can only change with the record, so the time is now kept per record and revision and read again only for records that changed. Same output.
- Health checks: the API is probed every 60 s (start period 60 s, probed every 5 s until healthy, 3 retries); the database every 30 s (start period 120 s, probed every 2 s until healthy, 4 retries), about two minutes to unhealthy as before.

## Neighbouring outlines follow their writes, exactly (schema 13)

Displayed outlines are calculated from the whole hierarchy: places of one kind share the ground among their members' Voronoi cells, and children are clipped to their parents. One moved boulder can therefore reshape places it does not belong to. Writers used to give every container of the affected families a revision-only rewrite inside their own transaction, about 900 records per Rockingest delivery (903 of 937 on 2026-11-09). Each one was a record write, a full-state change row and a replica re-fetch.

- A write that can move an outline (`outlinesMayChange`: kind, parent, archive, visibility, point, rough or not, and for places footprint, generated, imported, grouping membership) only inserts one `climbing.outline_dirty` row for its mutation, in its own transaction. The changed records themselves get their revisions as before.
- The outline reconciler (`outline-reconciler.ts`, started by `main.ts`) computes every displayed shape for the replica scope (`PUBLIC`, `MEMBERS`, `PRIVATE`, not archived) in a `REPEATABLE READ READ ONLY` snapshot, outside the write lock. It compares the result with `climbing.outline_shapes`, the shapes last published. A different hash is checked against the published shape within about 1 cm (Hausdorff distance 1e-7 degrees), because assembling the shared boundary network re-nodes an unchanged outline when a neighbour moves. It then takes the write lock briefly and gives a revision (actor `service:rockexplorer:outline-reconciler`, operation `EDIT`, decision `outline-reconciler:v1`, one `mutations` receipt) only to the records whose shape moved. The new published shapes are stored, and exactly the dirty rows the snapshot saw are cleared, in that same transaction. A mark made during the compute stays and causes the next pass. A failure before that commit changes nothing.
- Explorer and editor reads still compute outlines live behind the change-sequence fingerprint, so they need no revision. Only the replica feed (rockdev-cache) keeps outlines by revision. Neighbouring outlines now reach replicas 30 s to 5 min after the write instead of in the same transaction.
- Timing: a pass runs 30 s after the newest mark, at most every 2 min while marks keep arriving, and at most 5 min after the oldest mark. Passes never overlap (session advisory lock). A failing pass is retried at one poll (30 s), doubling to 10 min. Each pass that does work logs `climbing-outline-reconciled` with its duration, compute time, marks and bumps.
- First start with no `climbing.outline_watermarks` row seeds the published shapes without bumping anything and clears earlier marks; that seed is the start's pass. Every later start also runs one pass 30 s in, marks or not, so a release that draws outlines differently republishes exactly the outlines it changed.
- The seed takes the drawing it computes as already published. Ship a change to how outlines are drawn in a release after the one that first seeds (schema 13), or run `refresh-sector-outlines <uuid> all` after that release's start, which bumps every displayed shape. Plain `refresh-sector-outlines <uuid>` (algorithm 8) is the forced pass on demand, idempotent by mutation id. Algorithm 7 rewrote every place and rough boulder.
- Each pass logs `added`, `removed` and `moved` (all bumped) and `renoded` (recomputed within the tolerance, not bumped) separately, so a mass publish, e.g. a visibility flip, shows at a glance.
- Deploy: the migration and the image together (pin 13). The runtime role needs `outline_dirty` (insert, delete, sequence), `outline_shapes` and `outline_watermarks`; the migration grants them, and `ops/climbing/runtime-grants.sql` lists them.

## A lost database connection is not fatal — 2026-11-09 (1.13.37)

The owner's database pool had no `error` listener, so the database ending an idle connection (the owner DB recreation of 11-09 20:53) ended the API process until its restart policy brought it back. The pool now logs `climbing-database-idle-connection-lost` and carries on; checked against a throwaway database by terminating an idle backend.


## A project grade — 2026-11-10 (1.13.52)

User 2026-11-10: "introduce a Proj grade". `normalizeGrade` reads every printed project marker ("Proj.", "Proj", "Projecto", "Projeto", "Project") as the one grade `{system:'UNSPECIFIED', value:'Proj'}`, which every app shows as "Proj". `isProjectGrade` names it, and the explorer's grade sort puts projects after every ranked grade. No record fields change. The engine emits the printed marker as the grade.

## Grade alternatives show as a range, ordered by the lower grade — 2026-11-10 (1.13.51)

User 2026-11-10: a source that gives a grade as alternatives ("III ou IV") shows both, as a range, sorted and filtered on the lower grade. The owner resolves the engine's `source_alternatives` grade into one Font range (`gradeRange`, e.g. "3/4" under the 11-09 Roman-to-Font rule). Alternatives that are not comparable Font grades leave the problem ungraded with a `grade_unclear` review finding. The explorer's grade sort ranks by `gradeRank(gradeLower(value))`. No record fields change: ranges use the existing slash form of `grade.value`.

## Access records carry the stored end — 2026-11-10 (1.13.50)

For Rockdev's stored-ends drawing (D12b-3). Core `projectAccess` adds, per path, `presentedCoordinates` (the owner's stored line from `approachGeometry`: cut, or extended onto the sector's outline) and `terminal` (the owner's `approachTerminal`, or null). Per segment it adds `generated`. All three are optional in `ApproachRecordV3`, so records and offline snapshots saved before them still parse. There is no owner change.

## Very rough points and the UUID hotfix, together — 2026-11-10 (1.13.49)

Main after the owner hotfix 1.13.48 (released from a branch on 1.13.44) and the very rough releases 1.13.45 to 1.13.47 (never activated) were merged.
## Generated extensions have UUID identities — 2026-11-10 (1.13.48, owner hotfix on 1.13.44)

The generated extension segments were named `approach-terminal-<hex>`, which is not a UUID. Access records require UUID segment identities, so `projectAccess` refused every record set holding an extended approach. It was caught read-only before any request failed. They were detached by a reviewed owner mitigation (11-10 16:41, mutation 849b956b), and the terminal pass was stopped. `extensionIdentity` is now a stable name-based UUID. A legacy extension is archived and drawn again under its UUID, and a test runs `projectAccess` over an extended approach. The terminal pass also measured parking roads with one routing graph per parking, and the router kept up to four, which ran the owner out of heap (16:44). It now measures in one batched network per pass, only for parkings not yet measured on the current network release. Prepared graphs are also bounded by their shards' bytes (32 MiB). The pass no longer runs for media-only sector changes.
## Firm-only outlines with a minimum size; very rough boulders spread inside — 2026-11-10 (1.13.47)

User 2026-11-10, "firm-only, minimum size". A sector with very rough boulders and at least one firm one, whose firm ground is smaller than a disc of `VERY_ROUGH_MIN_RADIUS_METRES` (25 m), gets a fixed ring of shaping points 10 m round the firm points' middle. With the sector margin that is the minimum disc, and its parents include it. The ring never depends on the rough points. Very rough boulders already inside stay. The rest keep their sketch's arrangement, scaled about its middle to fit round the sector's label point and set along their sketch bearing, at least `VERY_ROUGH_SPACING_METRES` (5 m) from every other boulder of the sector (`spreadVeryRough`). Sectors without firm boulders are unchanged. A place merged from several source places shows the first three guide maps and lists the rest as the finding `source_maps_capped` (reason `cap`), instead of refusing the record.

## A sector of only very rough boulders keeps its sketch outline — 2026-11-10 (1.13.46)

Found by the production comparison for 1.13.45 (never activated). A sector whose boulders are all very rough showed its stored source polygon, an older and sometimes much larger calculation (Torre 1,091 → 53,395 m²). Such a sector now keeps exactly the outline its sketch gives it, as before 1.13.45.

## Very rough points never shape an outline — 2026-11-10 (1.13.45)

User 2026-11-10: "keep them in, mark them visually distinct as very rough, and keep them inside the already existing boundaries, dont expand the boundaries on their account". A sketch point more than `VERY_ROUGH_METRES` (500 m) in doubt (`isVeryRough`) no longer shapes any outline (sector hull, parents, the partition seeds) while its sector has firmer points or a stated outline. A sector drawn only by its sketch keeps the sketch's outline, with far outliers pulled in as before. The owner draws each very rough boulder inside its sector's outline: where it stands if that is inside, otherwise at the nearest point `VERY_ROUGH_INSET_METRES` (5 m) in from the edge, along its own bearing. The display style is #63 (94). There are no record fields; the outline reconciler republishes exactly the outlines and drawn points that change.

## A stored approach end never blocks a write — 2026-11-10 (1.13.44)

Found by the first terminal apply in production. There are no new record fields; the apps need not vendor this.
- Imported approach lines no longer snap onto the owner's generated extension segments (`reusablePathSegments` skips `generatedByOwner`). Following one re-planned the imported approach and left its stored cut stale, so every later source projection refused.
- `resolveRecordState` draws the walk whole when a stored cut no longer fits its segments, until the pass recomputes it.
- A write that moves the segment before a generated extension (a person in Rockdev, or a source) detaches the extension (`detachBrokenExtensions` in the owner's write path), so the continuity check never refuses the edit. The pass then draws a new end after it, reusing the same extension record.
- `repair-unbacked-corrections` drops the migration's correction as an owner repair (`dropOwnerCorrection`), which works where no source value remains; the editor's reset refuses that case.

## Stored variant claims always parse — 2026-11-10 (1.13.43)

Found in the schema-14 replay preview, before activation. `source_variant_of` became a core field validated on every stored upsert, and five delivered claims carry `printed: null`; the strict string would have refused every later projection, so every delivery. `printed` is nullable. Lesson: adding a field to `CORE_SOURCE_FIELDS` validates facts already retained, so check the stored shapes first.

## Parking road distance knows its coverage — 2026-11-10 (1.13.42)

Same owner release (schema 14), found in its production preview. `parkingRoad` is measured over every network shard within the 1 km search, a cross and both diagonals of the box (it read only the parking's own shard, so a road in the next shard went unseen). It also records `covered`: whether the pinned network maps any way at all there. `parking_off_road` holds a parking only where the network covers it. Consumers vendor 1.13.42 or later rather than 1.13.39, since the record schema gained `parkingRoad.covered`.

## Approaches end on the sector border, and the schema-14 owner release — 2026-11-10 (1.13.39)

Owner schema 14 (migration `014_approach_terminals.sql`, irreversible), with a new owner image. Consumers vendor this package and release their web apps.

- **Approach ends (user 2026-11-10).** The owner stores each complete approach's end against its sector's published outline (`approachTerminal`). A walk that enters the sector is cut at its first crossing. A walk that stops short is finished by a generated `PATH_SEGMENT` (`generated: true`, always the last `segmentId`, `approachTerminal.extensionId`), routed over a Rockdev trail within 10 m, the pinned way network, or a straight step of at most 40 m (routes at most 300 m and 3× the gap). Wider gaps stay as drawn, with the finding `approach_border_unreached`. An owner pass runs after outline, approach, segment and parking changes, and writes only what changed. An extension a person edits becomes theirs (`adoptedIds`). The first pass is the operator's reviewed `approach-terminals preview|apply`. `approachGeometry()` draws the stored line, and `meetSectorEdge` (the dashed connector) is removed.
- **Parkings.** `parking_far_from_sectors` (more than 5 km from every sector served) and `parking_off_road` (more than 150 m from a drivable way, measured by the owner pass as `parkingRoad`) hold an imported parking. A `ParkingClaim.sourceSubjectId` joins the sector to the one PARKING of that place. Operator `repair-unbacked-corrections preview|apply` drops positions a migration froze as corrections after their source withdrew them; people's corrections stay.
- **Problems.** `SIT_START` and `TRAVERSE` characteristics (registry v2) come from guide name notes. `variantOfId` (from `source_variant_of`) links a variant to its main problem on the same boulder, with no chains; `groupProblemVariants()` orders lists. `sourceGradeFindings` (from `source_grade_finding`) gives the review findings `grade_unclear`, `grade_overview` and `grade_misread`, and an unclear grade is not shown.
- **Guide maps.** Media kind `SOURCE_MAP` with `source {sourceId, sourceDocumentId, mapId, page, role: PAGE|FIGURE, crop, order}`, from the catalog provider, on areas and sectors (at most three maps, each one page image and at most one figure).
- **Owner behaviour.** Every refused source delivery logs `climbing-source-delivery-refused` and returns `detail` (which fact, expected vs current revision). A withdrawal for a record the owner never had is a 409 `withdrawal_without_record`. Media providers back off one at a time. Container opens frame access points only within 3 km of the container.

## The background chip tells the truth; container opens frame the sector and its parkings — 2026-11-10 (1.13.38)

Shared presentation only. There is no owner API or schema change, so the consumers vendor this package and release their web apps.

- `BackgroundWorkChip` (#55) says "Held back so the apps stay responsive" only while the host actually caps the background lane (`interactive.backgroundCpuQuotaPercent` set). Since topomare-platform #72 that happens only while people use the apps and the apps are starving. Otherwise, with work running, it says "Running at full speed". Before this, it said "Held back while the apps are in use" whenever someone browsed.
- Container opens (#56, user 2026-11-10) frame the displayed footprint plus the container's parkings and approach starts (`accessFramePoints`), for every container kind, and always ease to that frame, zooming in or out. A sector without parkings fits exactly its borders, and a point-only container without parkings gets its expansion zoom (17 for a sector). The expansion zoom is no longer forced: the opened container's members show by selection, through the adapters' `hierarchyExpansion`. Adapters: rockdev#110 (parkings only) and rockdb#55 (parkings and line starts, plus `hierarchyExpansion`).

## Approach derivations: computed metrics and the preferred approach — 2026-11-19 (2.4.4)

The user, 2026-11-19 (relayed by sidecar-e7): "all approaches need to have their steepness, distance and exposure calculated
automatically and a prefered approach should be calculated as well, which is rendered differently from non prefered approaches.
When a sector is mono approach, it is automatically the prefered. the preferd approach calculation reruns when new aproaches are
added. This was at one point described in prior code, to some extent." Praia da Aroeira was "an example of the prefered approach
being used completely errouneously": rules 5's mandated exposure → steepness → distance ranking chose the walk to the Espigão cliff
by 18 m with every rating UNKNOWN. Praia da Adraga's guide gives the parking and no walk (the boulders are by the lot).

- **Metrics** (`src/climbing/approach-metrics.ts`, one implementation; Rockdev's contracts re-export it). The owner samples the
  pinned DTM (`CLIMBING_TERRAIN_ARCHIVE`, content-addressed `.pmtiles`; `CLIMBING_TERRAIN_SOURCE_ID`) along the stored walk every
  10 m through the geography service's bounded `GET /v1/archives/:file` ranges with its own credential:
  - distance: the presented walk (parking to border, after terminals);
  - steepness: the prior code's stars, unchanged: steepest grade over max(30 m, 3 samples) ≤8% 3★, ≤15% 2★, else 1★
    (named constants; 10%/25% over 50 m was the alternative considered);
  - exposure: DTM-derived slope (`DTM_DERIVED_10M`) at 2.5 m and 5 m on both sides: >20 m of walk beside ≥45° is HIGH,
    beside ≥30° MODERATE, else LOW; below 80% terrain coverage UNKNOWN, never guessed. APPROACH_SAFETY stars LOW 3, MODERATE 2, HIGH 1;
  - Tobler walking time (6·e^(−3.5·|slope+0.05|) km/h). A step steeper than about 75 % takes at most its flat time plus 1 min
    per 5 m of height, the scrambling pace of a passage: Tobler's exponential gave Acesso base do Espinhaço 408 min for 1.3 km.
  Each record keeps `approachMetrics` with its basis (DTM source, sha256, walk sha256). A walk and DTM that did not change are
  never re-read, unless an operator names the approach (`approach-derivations apply <id>`). Precedence: a person's value, then a source-stated one, then the computed value (`resolution: 'DERIVED'`,
  labelled "Computed" in panels).
- **Preferred approach** (`src/climbing/approach-preference.ts`), per sector, rerun on every relevant change:
  1. a sector with one approach prefers it (SINGLE_CANDIDATE);
  2. otherwise only a walk that ends on this sector's border is a candidate (terminal ON_BORDER, CROSSED, or EXTENDED by a
     route or the ≤40 m straight step; a dashed NO_ROUTE connector beyond that is not, which excludes Aroeira's Espigão walk);
  3. a person's choice (correction, or a legacy Rockdev tier) stands and is never rewritten;
  4. then a source-stated preference (rules 6 `SOURCE_STATED`, with evidence);
  5. then the lowest Tobler time with HIGH ×1.5 and MODERATE ×1.15, comparing only candidates whose exposure is known; if it is
     unknown for all, the lowest time still wins (COMPUTED_EXPOSURE_UNKNOWN). With no time for any candidate nothing is
     preferred (NO_TERRAIN). Ties: distance, then id.
  It is stored as `approachPreference` with a `basis`; `shownPreferred()` stays the one drawing rule (obsolete never preferred).
- **Computed walk** (`services/climbing-api/src/computed-approaches.ts`). A sector whose source states no approach
  (`approachNotStated {evidenceIds}`) with a placed parking and no other active approach gets one owner walk, "Estimated walk (the
  guide states no approach)" (`computedApproach.method COMPUTED_FROM_PARKING_V1`). It follows Valhalla's path from the parking to the
  nearest border point (≤3 km), or a dashed estimated connector over a definite NO_ROUTE ≤150 m. A person's edit adopts it; a
  source walk or a withdrawn verdict retires it. It runs inside the terminal pass, on the same optimistic write boundary.
- **Parking road check** (Sintra, user 2026-11-19: "if they land outside the immediate vicinity roads and paths that should be a
  quality flag ... path or road of course").
  - `parkingRoad` is never written from a shard the run did not hold. Place P1 lies on the EN247-3 yet read "no way within 1 km". A stored `covered:false` is measured again.
  - Behind the derivations flag, `parkingRoad.wayDistanceMetres` records the nearest mapped way of any kind. `parking_off_road` then holds a parking more than 25 m from a road or path (`PARKING_WAY_METRES`). Until it is measured, the old 150 m drivable-road rule stands.
- **Contract: rules 6** (`CLIMB_RULES_VERSION=6`; rules 5 still accepted, since 6 only relaxes 5).
  - Dropped: `one_preferred_approach_required`, `approach_preference_binding` and `approach_preference_calculation_mismatch`.
  - A producer classification is optional, as source-stated claims only.
  - A `SOURCE_STATED` preference must carry its evidence, and only one per sector is allowed.
  - `approachNotStated` completes a sector's access when its verdict carries evidence.
- **Owner passes.** Approach derivations run on the terminal pass's schedule (own watermark scope per DTM pin, not woken by its
  own writes). Operator: `approach-derivations preview|apply [ids]` (preview proves it wrote nothing: change sequence, mutation
  count, record revisions); `approach-terminals preview` also lists `computed`.
- **Flip check.** `CLIMBING_APPROACH_DERIVATIONS` (compose, default `off`) gates every writer of the new fields:
  1. RockDB and Rockdev are live on a vendored core ≥ 2.4.4;
  2. Rockingest's schema copy accepts `approachMetrics`, `approachPreference.basis`, `computedApproach` and `approachNotStated`;
  3. `approach-derivations preview` and `approach-terminals preview` on the live owner;
  4. set `on:readers-checked:<who>@<date>` and the terrain pin in `/etc/topomare/rockexplorer-climbing/runtime.env`, recreate
     the API, run `approach-derivations apply` once (it seeds the watermark), and check both apps in a real browser:
     Arribas Direitas, Praia da Aroeira and Praia da Adraga, on desktop and phone.
- **Rollout.** Core, owner and the apps' vendoring; no migration.

## Grading-system names; one background-work read per address — 2026-11-21 (2.9.1)

UI-only, from the 11-21 checks:

- **Grading-system names.** A route's source and obligatory grades printed the system's key ("Grau da fonte: FRENCH V+"
  on Diedrito). `statedGradeText` names the system (`routeGradeSystemLabel`: French, British technical/adjectival, Saxon,
  Finnish, Norwegian, Brazilian, with the core's Portuguese; YDS, UIAA and Ewbank as their own names; unknown keys as given),
  and prints only the value when the source states no system (UNSPECIFIED). Cabo da Roca's Roman numerals stay French by its
  reviewer's 2026-11-12 statement (1.16.2); only their display changed.
- **Background work.** Every RockDB page load sent two `/v1/background-work` reads 13–51 ms apart (the header remounts the
  chip and each mount read at once). `readBackgroundWork` shares one read per address (and fetch implementation) for
  `MIN_POLL_GAP_MS` (5 s), in flight or done; a refusal (401/403) hides the chip as before and is not an unreadable reply.
- **Rollout.** Vendored into RockDB and Rockdev after 2.9.0 is live in both; no owner change.

## The rocks an approach reaches — 2026-11-21 (2.10.0, readers first)

A guide's walk often leads to one rock of a sector, not the sector as a whole: Espinhaço's "Acesso Baieta" leads to rock
Baieta (e7 and ingestion quality, 2026-11-21). An APPROACH may now name those rocks in `rockIds`.
- Each is a BOULDER or CLIFF of the approach's own sector (`sectorId`). The walk stays parented beside its sector, on its area
  or region, as before.
- A rock archived or merged away since is kept as history. A merge rewrites the id.
- `approachesForRock(approaches, rockId)` lists first the walks that reach a climb's own rock, then the sector's others. The
  record panel uses it.
- Optional and readers first: before 2.10.0 the strict record schema refuses the field. So the owner accepts it from
  producers only with CLIMBING_APPROACH_ROCKS on, once RockDB, Rockdev and Rockingest's bundle run 2.10.0.
- In that owner release, an approach that names a positioned rock is judged at its end against that rock (its footprint, or
  its point with the 15 m margin), instead of a sector hull.
- Then Rockingest fills `rockIds` from its name resolution.

## Route stubs, rules 7, network V2 — 2026-11-21 (2.11.0, owner r2110)

The user, on Altos Picos: "you could take existing trails to much closer and only then is no route truthful". The walk
was a 388 m dashed straight line beside the OSM paths. Its guide end lay 88 m from any walkable way, so Valhalla answered
171 at the 10 m alignment radius, and the whole walk became a NO_ROUTE connector. Valhalla now routes as much of a walk
as the network allows, and only the off-network remainder is unverified.

**Route evidence with stubs.**
- A route request may opt in with `route.stubs: true`. The owner passes it on only while `CLIMBING_ROUTE_STUBS` is on,
  which happens after the readers check, since older readers would draw a stub as a plain connector.
- On a 171 at the alignment radius, geography asks again with each end snapped to its nearest walkable way
  (`search_cutoff` 150 m, no radius).
- The answer is ROUTED with `stubs: {from, to}` in metres. A snap leg of 10 m or less stays inside the mapped line, as
  before (user, 11-19: short joins stay).
- Guards, in `ROUTE_STUB_*` / `routeStubsAcceptable`. Each falls back to today's NO_ROUTE 171:
  - a stub over 150 m (sea, islands);
  - stubs totalling half the straight distance or more (the network doesn't carry the walk);
  - a route longer than 2× the straight distance plus 200 m (another valley's path).
- A failed second call is unavailable, never a result.

**Rules 7.**
- A ROUTED connector may be [stub] + one OSM section + [stub], each stub a straight two-point estimated connector.
- The owner checks that split exactly against its ledger receipt.
- Readers draw a stub inside a ROUTED connector dashed, as "Não verificado", and the mapped part as the walking path
  from OpenStreetMap via Valhalla.
- Rules 7 only relaxes rules 6, so 5, 6 and 7 are accepted.

**The terminal pass (owner).**
- A delivered walk ending in a route stub, on a sector with its own border, follows its mapped path as far as that path
  brings it toward the sector.
- When the path passes nearer the outline than the stub's unverified remainder does, the walk is cut at the path's point
  nearest the outline (`walkNearestToOutline`) and finished straight to the border from there.
- On the real Altos fixture that's ~19 m dashed instead of the 88 m stub.
- On a sector with no border of its own, the stub runs to the sector's point (OWN_END).
- The owner's own extensions don't opt into stubs yet; that's a follow-up.

**Network V2.**
- The pinned pedestrian network dropped every access=no|private way even with foot=yes|designated|permissive, while
  Valhalla walks them. Examples: Cabo da Roca's service road 634101868, which left Baía Assentiz with a 75 m unverified
  piece, and the Serra de Sintra park roads, e.g. 122716475 on the Altos Picos route.
- `pedestrianDirection` (core and geography-contracts, kept identical) now lets an explicit foot permission override a
  prohibitive access.
- Network builds are `ORIGINAL_OSM_NODE_PEDESTRIAN_V2`, with release ids `osm-pedestrian-<sha24>-v2`. V1 releases are
  kept.
- The core shard schema validates edges with this rule, so the runtime switches to a V2 release only after the owner,
  Rockingest and the readers all run 2.11.0.
- Sintra–Cascais fixture: +310 distinct edges, 0 removed.

**The graph follows the writes (owner, 2.10.0).**
- Under writes each delivery cost two full parses of ~7,900 states: its own load under the write lock, and the next
  snapshot build's, since the write moved the change sequence. After a burst the process kept the parse high-water mark
  (r292, 11-21 13:42: anon 554 → 1,025 MiB for 8 deliveries, given back after a few idle minutes).
- Now a delivery, after writing its records and still inside its transaction, stages the shared graph as it leaves it:
  - the states it already loaded, with exactly its changed rows read back and parsed as a fresh load does;
  - in the same id order, with the alias rows read the same way;
  - keyed by its post-write key.
- The next snapshot build adopts it when its own key matches (`graphFollowedWrite`), so a rolled-back delivery is never
  adopted. Bodies are byte-identical to a fresh load.
- Other writers still invalidate the graph by key.
- Each rule refusal now leaves one owner log line, `climbing-rules-refused`.

## The record view's JSON schema says `located` — 2026-11-21 (2.9.2)

2.9.0 added the optional `located` boolean to RecordViewV2 (the record and each child, sent only with CLIMBING_VIEW_LOCATION
on) in the Zod schema. But `schemas/climbing/rockexplorer.rocksuite_record_view_v2.schema.json` was not regenerated, so
2.9.0 and 2.9.1 shipped a JSON schema without it, and `npm run schemas:climbing:check` failed. Regenerated; no other schema
changed. Consumers that validate record views with the JSON schema need 2.9.2 before CLIMBING_VIEW_LOCATION is turned on.
The release kits now run the schema check.

## "Por localizar": records nothing places on the map — 2026-11-21 (2.9.0)

e7's ruling (2026-11-21): a guide's "Por Localizar/Documentar" climbs deliver with the location as an explicit omission and
nothing invented. They must show visibly as unlocated. 032a79 found that both apps listed such climbs (95 legacy
sector-owned problems are live) by name only, with no marker and nothing saying unlocated.

- `recordUnlocated(id, records, children)` (core `unlocated.ts`):
  - A climb is placed by its own stated point, or by its rock (the first BOULDER or CLIFF up its parents, itself placed).
  - Any other place is placed by its own point or outline.
  - A container is placed by its own point or outline, or by any placed descendant that is not archived.
- `recordUnlocatedLocally(record)` is what one record tells when the owner does not say: a sector-owned climb with no point,
  or a rock or parking with no point or outline. Containers are left unmarked.
- Record views carry `located` for the record and for each child, but only with **CLIMBING_VIEW_LOCATION** on. The view and
  its children are strict, so readers before 2.9.0 refuse the field: RockDB, Rockdev and Rockdev's offline vaults run 2.9.0
  first, readers-first.
- Presentation:
  - a "Por localizar" tag beside the kind and stage tags;
  - the source whereabouts (`climb.locationHint`) first in Details;
  - ClimbDeliveryDetails gets `locationKnown`, so a later located position ends the location omission's notice;
  - child rows show the grade and "Por localizar".

Learning and LiDAR need nothing new: placement learning labels only placed rocks.

**Owner, in the same release (r290): delivered walks on a sector with no border of its own keep their own end.**
- A sector states a border when it has its own outline (footprint) or a guide's boundary (GUIDEBOOK); see
  `sectorHasOwnBorder`.
- Without one, its drawn outline is only the hull of whatever of it has been delivered. Espinhaço's one cliff gave a 15 m
  circle, and the terminal pass drew FREE extensions of 68–116 m back to it from three guide walks that end at the guide's
  wall (e7, 2026-11-21).
- Such a delivered walk is never EXTENDED: it keeps its own end, nothing is stored (outcome `OWN_END`, finding
  `SECTOR_WITHOUT_BORDER`), the owner's extension is retired, and Valhalla is not asked.
- An end marked short (UNREACHED) was measured against that same partial hull ("ends 363 m from the sector", Espinhaço's Baieta
  walks): from owner r291 it keeps its own end too, with no label (e7, 2026-11-21).
- These stay as they are:
  - a cut where a walk crosses the hull (it ends where its rocks begin, the user's 11-19 rule);
  - a start inside;
  - walks people drew in Rockdev;
  - any walk whose extension people adopted.
- The border audit does not check a terminal-less walk on such a sector against the hull.

## One guide-map page per map; content-free re-deliveries change nothing — 2026-11-21 (2.8.9)

**Guide-map pages.** A guide-map page the catalog provides (`providerMedia`) is shown once, as the provider's. A contributed
copy of the same page, under its own id, is dropped from the resolved record. "The same page" means the same map, page and
role (PAGE or FIGURE). A copy used to repeat the page and break the guide-figure rule: Altos Picos abc1837b had d6c44b29
beside the provider's 49f143fa, and 26 adopted records were refused on 2026-11-21. Rockingest's hotfix-4 already sends the
provider's own object. This makes the owner safe against any producer, or any stored contribution, that still carries a
copy. Contributed pages the provider does not hold stay. A provider page a person suppressed stays suppressed: its copy does
not stand in for it. `guideMapPage()` gives a page's identity.

**Content-free re-deliveries.** About 15% of consecutive delivered revisions (32 of 219 in 24 h) state exactly the same
records, with only bookkeeping changed: assembly, dependency hash, revision numbers and consumed `replaces`. The owner
stored each claim with the producer's new record revision. So every carried record got a new revision and a change row.
That moved the global change sequence, and with it every source's snapshot tag, and made other climbs' `referenceRevision`
stale (409, re-assembly). Now `acceptClimb` keeps the held contribution and its revision when a claim states exactly what
the owner holds for that key apart from the revision (`sameContribution`): fields, evidence, publication, asserted fields,
unverified marks and withdrawal. The climb head still advances. Rockingest's train 16 also skips such deliveries.

**One parsed graph per change sequence.** Every assembly-snapshot build re-read and re-parsed all ~7,900 states: 1.5–4.5 s
and ~250 MiB transient each. After a burst of builds the process kept that churn as a plateau of ~1.2 GiB; the same happens
on r287 and with retained aliases off (25 builds in a throwaway: ~770–805 MiB, kept after a forced GC). Builds at the same
change sequence now share one parsed graph, for every source. The key is the snapshot tag's graph part, read in the
build's own transaction: the newest change sequence plus the alias count and newest alias. Every record write adds a
change row under the climbing write lock, and every alias change comes with record changes, so an equal key means the
same states and aliases. Writes still load their own graph under the lock. At most one graph is held. The build log line
says `graphReused`.

No new shape for readers: the apps receive resolved records from the owner, and an older reader accepts the result.

## The catalog's own maps need no climb-asset receipt — 2026-11-21 (2.8.8, owner only)

Since Rockingest's hotfix-4, a delivery carries a guide map the catalog already provides (`providerMedia`) as the
provider's own media object, with the provider's id, instead of a copy under a new id: a copy repeated the map's page and
failed the guide-figure rule. The owner's evidence step asked the catalog for a climb-asset receipt for every CATALOG item.
The catalog keeps its source maps outside its climb assets, so it answered 7 receipts for 8 ids. Every such delivery got 503
`source_evidence_unavailable` on every retry (Altos Picos, 2026-11-21 07:48).

The rule (e7): a CATALOG item that the owner already holds as provider media, READY, on the same record needs no
climb-asset receipt. "The same" means id = assetId, sha256, byteSize and mimeType all equal. The owner's evidence for it is
its own snapshot of the catalog (media synchronization), read from the owner's records outside the write lock, like every
proof.

Everything else still needs its receipt:
- the same id on a different record;
- a different hash, size or type;
- a provider item that is not READY;
- an item whose id differs from its asset id.

If the owner cannot read what it holds, every item needs its receipt, as before.

Each unverifiable delivery now leaves one owner log line, `climbing-evidence-unavailable`, naming the failed check: `seal_*`,
`source_receipt_*`, `catalog_receipt_*` or `catalog_media_inconsistent`. The response body stays
`source_evidence_unavailable`. No schema, rules or core-package change; the core tarball stays 2.8.7.

## A container's boundary and footprint resolve together — 2026-11-21 (2.8.7)

Core + owner; no record shape changes and readers need nothing new. `container.boundary` (basis GUIDEBOOK or UNKNOWN) and
`spatial.footprint` are one source assertion. Source resolution chose them independently, so a newer reading that restated
only the position won `spatial` and dropped a guidebook outline beside its GUIDEBOOK boundary (Serra da Freita,
`source_boundary_basis_mismatch`, raised in Rockingest's assembler on vendored core). The decision (e7 with ingestion
quality, 2026-11-21):
- A claim that STATES geometry (a GUIDEBOOK block with its footprint) owns both: the record's boundary and footprint
  resolve from it together, whichever claim wins the rest of the block or of `spatial`.
- An UNKNOWN block asserts no geometry and never displaces one. Rockingest's honest UNKNOWN block on a record it adopts
  (whose outline other contributors state) keeps rules 5/6 satisfied and that outline: the footprint stays with whoever
  states one, apart from the rest of `spatial`.
- Records with no container block anywhere resolve `spatial` as before.
- `assertImportedBoundaries`: on a resolved record a GUIDEBOOK boundary needs a footprint, and an UNKNOWN one may show
  another contributor's outline. A delivered claim (`{claims:true}`, delivery validation) is strict: its boundary is
  GUIDEBOOK exactly when it carries its own footprint.
Also in 2.8.7 (diagnosis only, no rule change): the guide-map refusal "A guide figure must identify every consecutive
original page exactly once" names the figure's media id, its map, the page list (and the joined pages, the figure's page, a
second figure or a mixed order/source) and sets its path to that media entry. Rockingest's assemblyFailure could not say
which figure or pages (4 Altos Picos climbs, 2026-11-21).
Rollout (e7): this core, then the owner on it, then Rockingest's bundle vendors it (train 16), with the owner live first.
The release kit re-resolves every stored record on the old and new core, and simulates Rockingest's next claims on
adopted records (Serra de Sintra, Serra da Freita, Tapada, Capuchos).
## Shared panel wording — 2026-11-21 (2.8.6)

UI only, no owner change. It is based on 2.8.5, so the package is a superset of what the owner runs.

- **Grade and quality rows.** With nothing recorded, the row reads "Grau Não registado" once. The status tag is shown only when
  the value comes from somewhere (consensus, provisional, source, starting grade, scale unknown). Until now, both apps read
  "Grau Não registado [Não registado]" (11-21 browser check). An unscaled quality reads "4 · escala desconhecida" with the tag
  "Fonte", not "[Escala da fonte desconhecida]" a second time (a2).
- **Portuguese.** Strings the shared UI picks by a condition now have the core's Portuguese, for example
  `t(failed?'Topo processing failed':'Original topo · processing incomplete')`, panel states, search and thematic-layer
  messages. The coverage test reads both literal branches of t()'s first argument; a default after `??` is a map key, not a key.
- **Explorer media.** `ExplorerMedia` names `GUIDE_DRAWING`, every kind the explorer item carries. A drawing is ordered after
  topos and never has a topo presentation, so an application no longer drops drawings by hand to narrow an item's media.
- **One opportunity, one name.** `candidateGroupPresentation` gives each group an `item` label ("Boulder opportunity", "Oportunidade de bloco") next to the group's `label` ("Boulder opportunities"). A panel title or a choice names one opportunity with `item`; Rockdev titled a single opportunity with the plural group name (11-21 browser check).
- **Rollout.** Vendor into RockDB and Rockdev; no flags, no migration.

## Delivery identity guards — 2026-11-21 (2.8.4)

Owner-side only; no record shape changes and readers need nothing new. Serra da Freita's two climbs (2026-11-21) were
re-assembled after the guide outline gave every container a node subject: their delivery named a new region, area,
sector, parking and walks beside the live ones. Only the parking's content-keyed alias stopped it; a source without such
a parking would have been accepted, duplicating its places.
- `duplicate-containers.ts`: a delivery may not create a second copy of a place its source has. A NEW region, area or
  sector with the same normalised name under the same parent as a live one of that kind holding the source is refused,
  and so is a NEW parking with the same name within 100 m of one. A re-identified chain is caught at its topmost new
  container; a container the same delivery retires is a replacement. Reason `duplicate_container_same_source`.
  Cliffs and boulders too (Cabo's Placa Deitada): the same real name (not "Unnamed …"; a prime counts, "Boulder I'" is not
  "Boulder I") under the same parent within 50 m. Bringing back an ARCHIVED twin counts as creating one.
- Operator `archived-twins preview|rehearse|apply <sha> <who@time>` (`archived-twins.ts`): an archived place still holding a
  source's aliases beside a live place of the same kind, name and parent from that source is merged INTO the live one with
  the owner's identity merge (aliases, contributions and references move; recorded in identity_merges, reversible). Only
  this pass may merge an archived source. Rock placeholders, parkings, twins with person work (a correction on the archived
  twin, or on the live one when photos move), rocks more than 50 m apart and ambiguous twins are left
  for a person. 2.8.5 (e7 in the user's stead, 2026-11-21): photos people took in Rockdev on an archived twin (BLOCO 4/6,
  invisible since it was archived) move to the live twin when the two are the same rock: same name and parent, within 10 m
  when both positions are known (the archived one's from its newest contribution), no person correction on either. Each
  pair runs under its own savepoint and stays only when it proves out: only the pair and its referrers revised, no alias
  left on the archived twin, archived stays archived, and the live twin changes only by the added photos (and their order);
  otherwise that pair waits. Rehearse rolls everything back; apply commits the pairs that proved out.
- A delivered alias owned by another record is a named refusal, `delivered_alias_owned_elsewhere`, no longer a 409.
  Rockingest re-assembled 409s every 45–70 s; it holds 422s. A race stays a 409 (e7): the alias row created, or its
  record a MERGE target, after the assembly completed less 10 minutes.
- Every refusal logs `climbing-delivery-refused` with its ids, and every 409 logs `climbing-conflict` (code, message,
  route). Before, neither left an owner log line.
- `CLIMBING_SNAPSHOT_RETAINED_ALIASES` (`off` | `on:readers-checked:<who/when>`, both compose blocks, in the snapshot tag):
  the assembly snapshot also lists the aliases of records the source once contributed and no longer does (every
  contribution withdrawn). Their `source_access:<sha256>` aliases carry no source id, so the list missed them (the
  archived parking e7478e70 was invisible to Rockingest). Such a record is not in `records`: Rockingest must accept an
  alias whose record is absent before this is turned on. Off, the snapshot is byte-identical.
- Memory (b9 2026-11-21, r283 rss swinging 260–745 MiB): a snapshot build loads the whole graph (~350 MiB for ~1.6 s), so
  builds now run one at a time. A request that waited answers from the cache when the build ahead of it made its tag;
  tag checks and cached answers stay concurrent. `CLIMBING_RESPONSE_CACHE_MIB` (16–512, default 128, API block) sets the
  shared response budget without a release. The budget counts UTF-8 bytes; a string with any non-Latin-1 character takes
  up to twice that in V8.

## Owner release after r271: exposure v2, Proj routes, placeholder repair, response budget — 2026-11-20 (2.8.3)

Owner-side only; readers need nothing new beyond 2.8.2. Everything that changes stored records is dark or an explicit pass.

- **Approach exposure v2** (plan `docs/approach-exposure-sac.md`, e7's rulings Q1–Q6), behind `CLIMBING_APPROACH_EXPOSURE_V2`
  (`off` | `on:readers-checked:<who/when>`, both compose blocks):
  - `approach-exposure-v2.ts` (core, pure): SAC distribution and graded fraction of the walk's 10 m samples; the rating is
    the worse of SAC (T4–T6 HIGH, T2–T3 MODERATE, strolling/T1 LOW only with 80% graded, else UNKNOWN) and the passages;
  - a vertical passage's span (top to bottom, else ±max(10 m, height)) is skipped by steepness and walking time, and its
    allowance goes to `passageSeconds`; the result is metrics v2;
  - `approach-grading.ts` (owner): a sample's grade comes from the bound network edge of a FOLLOW step (read from that
    release's shard), else from Rockdev path metadata, else it is ungraded. Map matching of imported free sections comes
    later; until then they are UNKNOWN, never guessed;
  - traversed OSM ways tagged as ladders, rungs, stemples, safety ropes, assisted trails or via ferratas give derived
    passages (origin OSM, way ids); a stated passage of the same kind within 25 m counts once;
  - Q4: under v2 an UNKNOWN exposure ranks as MODERATE (×1.15) in the preferred-approach ranking only;
  - `approach-derivations preview --exposure-v2` previews it before the flip and writes nothing. Off, v1 is unchanged.
- **Project routes** (user 2026-11-10 "introduce a Proj grade"; routes 2026-11-20): a roped climb whose stated grade leads
  with a project marker resolves to `{UNSPECIFIED,'Proj'}`; the conversion keeps the printed source ("Proj. (8?)"); no
  `route_grade_unresolved`. The operator pass `project-routes` re-resolves the stored ones.
- **The "Approach" placeholder** (#145, `docs/approach-placeholder-names.md`): behind `CLIMBING_UNNAMED_APPROACHES`
  (`off` | `on:readers-checked:<who/when>`, both compose blocks), the owner writes `''` for an unnamed approach or segment.
  Off (the default), it keeps the old placeholder, because Rockingest's bundle parses snapshots strictly and refuses an
  unnamed approach until it runs 2.8.2 (train 15b). The operator pass `approach-placeholder-names` empties the stored placeholder on producer-named records only.
  It skips a person's correction, a human-created record, a person mutation, or another source's name. Apply requires the flag
  on and the readers-checked note (every reader on 2.8.2).
- **Repair passes** (`record-repairs.ts`): `preview` (read-only), `rehearse` (applies inside the transaction, proves that
  exactly the planned records were revised and nothing outside them, rolls back, and reads the counters again), and `apply
  <plan sha256>`. A record whose re-resolution would change any other field is left alone and reported.
- **Passage climbs** (2.8.2 `climbIds`): they must be climbs of the approach's sector. The delivery rule
  `approach_passage_climb_scope` checks those the delivery carries; the write funnel checks the rest, also when a named
  climb moves sector.
- **Response budget** (`byte-cache.ts`): editor map pages, the editor workspace and assembly snapshots share 128 MB (32 MB
  per entry, least recently used first). The editor page cache was bounded by count alone (64 × up to 30 MB per snapshot).
- **Assembly snapshots** (`snapshot-tag.ts`): the ETag names the highest change sequence, the alias count and newest alias,
  the source's climb heads, the build commit (`ROCKSUITE_SOURCE_COMMIT`) and every content flag. A matching
  `If-None-Match` gets 304; a known tag is served from the budget; the body is byte-identical to before.
- **Memory line** (`climbing-memory`): every minute, with the response caches' size by kind.

## Unnamed approaches and leaves opened from far out — 2026-11-20 (2.8.2)

e7 for the user, 2026-11-20, after the RockDB 2.6.6 release check (032a79):
- **Unnamed approaches.** 472 of 545 owner approaches carry Rockingest's placeholder name "Approach", which Portuguese pages
  showed as the card title. Three layers: Rockingest stops writing a name the guide does not give; the owner (a2) clears the exact
  placeholder on producer-generated approaches once both applications show the fallback; and the display (this release):
  - `givenApproachName` (`src/climbing/approach-name.ts`): an empty name and the exact placeholder "Approach" (after trimming,
    case-sensitive) are no name. Only approaches are read this way; a route or problem called "Approach" keeps its name, and a
    name a person typed is shown as given.
  - `approachDisplayName`: no name reads "Aproximação" / "Approach", or "Aproximação desde <parking>" when the approach's start
    parking is known. `AccessCard` applies it to every approach card (`parkingName`), the map's walk labels through
    `ExplorerApproachLine.parkingName` and the `approachLabel`/`approachFromLabel` actions, and `recordDisplayName` to an
    approach's panel and breadcrumb. `pathDisplayName` treats the placeholder as no name too. `parkingName` is filled by the
    applications from their own parking items, so the owner emits nothing new.
  - **Readers accept the unnamed approach** (a2): `ClimbingRecordSchema` refused an empty name on APPROACH and PATH_SEGMENT in
    every core up to 2.8.1 ("A container needs a name"). Both may now be unnamed; SECTOR, AREA, REGION and PARKING are still
    refused. Nothing is unnamed until every reader (RockDB, Rockdev live a few days, Rockingest, the owner) runs 2.8.2 or later.
- **Passage scope** (a2): `ApproachPassageSchema.climbIds` (optional, unique, at most 64) names the climbs a passage serves when
  the guide scopes it ("Para as vias 1 e 2 … acesso em rappel"); absent, it serves the whole approach. Readers only; passages
  stay dark, and the display ("Para: …") comes later.
- **Leaves opened from far out.** A link, the list or search could open a boulder, gym or parking at world zoom: a visible object
  kept its zoom (`focusMapObject`). Below `OBJECT_CONTEXT_ZOOM` (13) a selected object now opens at `OBJECT_SELECTION_ZOOM` (16);
  at 13 or closer a visible object still only pans clear of the panel.

## Approach passages shown in both applications — 2026-11-20 (2.8.1)

2.8.0 (a2) lets approaches carry technical passages (rappels, via ferratas, climbing, downclimbs, scrambles, ladders, rungs, chains,
fixed ropes, assisted passages) and v2 metrics. A passage accepted but not shown is worse than none (e7), so the owner's
`CLIMBING_APPROACH_PASSAGES` opens only once both applications run 2.8.1, Rockdev web has been live a few days and Rockingest's bundle
runs 2.8.0 or later. The display (032a79):
- **Card** (`ApproachPassageBadges`): each passage kind on the approach's card, a high one (rappel, via ferrata, climbing, downclimb,
  scramble) stronger, and "Sem retorno" when one cannot be undone.
- **In full** (`ApproachPassageList`): kind, where (only without a point: "No início", "No fim", "Ao longo do percurso"), grade,
  height, length, rope, harness, anchors, direction, retreat, gear to bring, note. What a walker needs and the guide does not say is
  said: grade for climbing kinds, height for vertical ones, rope for a rappel, harness and anchors where they apply, retreat for a
  rappel or downclimb ("não indicado").
- **Time:** with v2 metrics the walk shows `toblerSeconds + passageSeconds`.
- **Map** (`accessPassageMarkers`, `ExplorerAccess.passages`): a marker at the passage's top, red for a high one and amber otherwise,
  labelled with its kind, with a dashed drop to its bottom when known; hidden with its approach when obsolete walks are hidden.
  Explorer approach items carry `details.passages` for the adapters.

## Approach exposure from SAC grades and technical passages: readers — 2026-11-20 (2.8.0)

The user, 2026-11-20 ~17:10Z (via e7): "no terrain exposure, keep it sac derived". Technical passages (a rappel, a via
ferrata, a climbing passage) make an otherwise safe walk more exposed; tide stays in its characteristic. The plan is
rockexplorer#144 (`docs/approach-exposure-sac.md` on its branch), with e7's rulings on Q1–Q6.

2.8.0 ships the **readers** only. The owner computes and emits nothing new until a later owner release.

- **`approachPassages`** (`src/climbing/approach-passages.ts`): an optional APPROACH field, at most 32 per approach.
  - Fields: kind, position (point, bottom, START/END/ALONG/UNKNOWN, precision), vertical and length metres, grade as
    printed, gear (rope, harness, anchors, items), committing, direction, note, evidence, origin SOURCE/OSM/PERSON, and the
    OSM way ids for OSM passages.
  - It reaches the V3 access projection as `paths[].passages` for badges and markers.
- **Rating rules:**
  - `passageRating`: RAPPEL, VIA_FERRATA, CLIMB, DOWNCLIMB and SCRAMBLE (unroped, e7 Q2) are HIGH; LADDER, RUNGS, CHAINS,
    FIXED_ROPE and ASSISTED are at least MODERATE.
  - `sacRating`: T4–T6 HIGH and T2–T3 MODERATE from any known stretch; strolling/T1 LOW only with ≥80% of the walk graded
    (Q1); otherwise UNKNOWN, never guessed.
  - `combinedExposure` takes the worse of the two.
  - `passageAllowanceSeconds` (Q3): a rappel 10 min plus 1 min per 10 m; a climb, downclimb or scramble 5 min plus 1 min
    per 5 m.
- **`ApproachMetricsSchema` is v1 | v2.** v2's exposure carries `sac {highest, gradedFraction, distribution}` and
  `passages {rating, kinds}`, plus `passageSeconds`, with basis `SAC_PASSAGES_V1` (DEM, graph and network bindings). The
  owner still writes v1.
- **Delivery rules** (reasons only):
  - `approach_passage_origin`: a delivery states only SOURCE passages;
  - `approach_passage_evidence_required`;
  - `approach_passage_off_walk`: a positioned top or bottom lies within 25 m of the approach's delivered walk.
- **Owner gate `CLIMBING_APPROACH_PASSAGES`** (default `off`; `services/climbing-api/src/approach-passages-gate.ts`; API and
  operator). While off:
  - a delivery carrying passages gets 422 `approach_passages_disabled`, before any proof;
  - every other write that would add or change a record's passages (an editor patch, a merge, an operator pass) gets 409
    in `persistGraph`.
  - So no pre-2.8.0 reader, Rockingest's strict bundle included, ever sees one.
  - e7 flips it once both apps run 2.8.0, Rockdev web has been live a few days, and Rockingest's bundle runs 2.8.0 or later.
- `EditorCommandV2Schema` carries an explicit type: its inferred declaration outgrew what tsc serializes.

## Guide drawings: the guide's drawn topo, read-only — 2026-11-20 (2.7.1)

The user, 2026-11-20 ~17:45Z (via e7): a climb whose guide gives only a DRAWN topo (a sketch, not a photo) is delivered, and both
applications show the drawing as the guide's original illustration, read-only and never editable, like source maps; a real photo
topo replaces it when one is found. Photographs with printed lines keep the 11-09 rule. Definition by a2, display by 032a79.

- **Model.** `MediaReference.kind` gains `GUIDE_DRAWING`. It reuses the source-map `source` (sourceId, sourceDocumentId, `mapId` as
  the figure id, page, printedPage, FIGURE with a crop or PAGE without), lists the climbs it shows in `problemIds` (at least one),
  comes from the CATALOG, and carries no presentation, publication, imageView or preparation: it is never a topo or drawing base.
  It sits on a rock, on the climb itself when there is no rock, or on a sector when it spans rocks. "Only a source map or a guide
  drawing names a source page."
- **Binding.** `mediaForRecord` shows a climb the drawings of its holders (rock, sector) that list it, and a rock those of its sector
  that list one of its climbs; unknown ids are ignored.
- **Display (`GuideDrawings`).** A drawing counts as a topo, so the Topo/Topos sections appear. Its card reads "Croqui do guia ·
  <guide>, p. N" (printed page), the figure shown and its page one click away, with no overlay and no draw, replace or cleanup
  action in either application. Its climbs are listed beneath in the shared row format, numbered by their printed label. A published
  photo topo listing a climb supersedes the drawing for that climb; a drawing covering no climb is not shown.
- **Offline and bytes.** Both applications fetch media by sha256 (RockDB `/v1/explorer/media/:sha256` through the owner's media
  download, Rockdev's record-view media), so drawings travel like any record image, online and in saved vaults.
- **Readers first.** Readers before 2.7.1 refuse the kind (strict MediaReference), Rockingest's bundle included (core 2.4.4 parses
  snapshot boundary records strictly). The owner's intake flag `CLIMBING_GUIDE_DRAWINGS` (a2) opens once both apps run 2.7.1,
  Rockdev web has been live a few days and Rockingest's bundle vendors 2.7.1 or later. Until then train 15 delivers drawn topos as
  CATALOG TOPO with an ORIGINAL image view, which every reader shows as a plain image card.

**Owner side (sidecar-a2):**
- **Delivery.** A delivered GUIDE_DRAWING names this source and a delivered document version (`source.sourceId` is the
  delivery's source and `source.sourceDocumentId` is among `delivery.sources`). Otherwise: 422 `guide_drawing_source_binding`.
- **Intake gate.** `CLIMBING_GUIDE_DRAWINGS` (default `off`; `services/climbing-api/src/guide-drawings.ts`; compose passes
  it to the API). While off, a delivery carrying one is refused with 422 `guide_drawings_disabled`, before any proof or
  write. e7 sets `on:readers-checked:<who>@<date>` once both apps run 2.7.1, Rockdev web has been live a few days, and
  Rockingest's assembler bundle (strict owner snapshots) runs 2.7.1 or later.
- **Read-only for people.** `editRecord` refuses any patch that adds, changes or removes a guide drawing (409 "A guide
  drawing is the guide's original"). Hiding one (its `visibility`) is allowed. So no person and no raw `media` patch can
  create one, and only deliveries, behind the gate, ever store one.
- **Source-owned under a media correction.** Resolution keeps the sources' current guide drawings even when a person has
  corrected the record's media, carrying that person's visibility choice for the same media id.
  - A producer's TOPO → GUIDE_DRAWING replacement is a plain media change: a contribution revision with no identity,
    alias or withdrawal effects. Re-deliveries keep the media id.
  - A drawing its source withdraws disappears.
- **Import findings.** `problem_without_description_or_topo` counts a guide drawing listing the problem (on the problem,
  its rock or the rock's sector) as its topo.
- **Completeness is unchanged.** A drawing is neither a photograph nor a vector line, so the producer keeps verified
  omissions for `photograph` and `line` ("the guide gives only a drawn topo").

## The record panel shows what each entity is about — 2026-11-20 (2.7.0)

The user, 2026-11-20: the panel was "identical for a boulder, a sector, an area, a region, a gym", which "doesn't make sense";
what one wants first is "for climbs the corresponding topos, for rocks all the topos it has, for sectors the approach". History
was never filled by the contract, so it goes; Overview becomes Details and is not first for climbs and rocks. The apps were also
still "unnecessarily different" around the panel. Plan approved by the user (032a79's record-panel overhaul).

`src/climbing/record-sections.ts` decides each record's sections, in order; a section appears only when it has content, and the
panel opens on the first one shown:

| Record | Sections |
|---|---|
| Problem, route, pitch | Topo (its topos, description and characteristic tags; a route's length, protection and pitches) · Details · Sources |
| Boulder, cliff | Topos (each topo with its climbs, then "Not on a topo yet"; without any topo: Problems / Routes) · Details · Sources |
| Sector | Parking and Approach · Boulders / Cliffs / Boulders and cliffs · Details · Sources |
| Area, region | Sectors / Areas · Details · Sources |
| Gym, parking, approach, path segment, scouting area | Details · Sources |

Climbs and rocks no longer repeat their sector's approach (the user's table). Details holds the description, every qualified
statement except, for a sector, how it is reached (that stays with its approaches), the ratings breakdown, coordinates, a gym's
facts, a parking's route button, an approach's walk, and the ascent history: the 40 Cabo da Roca routes' `information.history`
OPENED entries read "Aberta por Yolanda Safont, Paulo Roxo em 24/04/1999", each statement once (`AscentHistory`, with the
history and first-ascent unverified marks). The header counts a place's climbs and shows a climb's quality beside its grade.
Every unverified mark stays at its field; the summary is at the top of every section, the notes in Sources.

Keys: `climbing`, `access`, `places`, `details`, `sources`. `normalizeRecordSection(key, view)` maps `media` to `climbing`, and
`overview`, `history` or a key the record does not show to its first section, so saved links keep working.
`normalizePlaceSection` (no view) returns undefined for those, meaning "the first section". Section buttons carry
`data-section`. Applications put their own content into `RecordDetails content={{details:…}}` (which keeps that section shown)
and their record actions into `RecordNavigation actions`. Both apps use `useRecordSection` (a new record opens on its first
section; Back restores the earlier one) and `recordPanelBackLabel` (Back only when there is somewhere to go back to: "Back to
<name>", "Back to results", "Back to list"; opened from the map, Close returns to it).

The panel also read differently per app (032a79's step-0 probe of both live apps, 11-20): the same English keys were translated by
each app's dictionary first ("Sources": RockDB "Fontes", Rockdev "Origens"; "History": "Histórico" / "História"), and Rockdev always
showed "Back to map". From 2.7.0, in Portuguese the core's own wording wins and an application's dictionary only fills what the core
lacks; credit labels such as "Source document" are translated too. The panels also used different fonts (Rockdev served Noto
Sans; RockDB 404'd it, so its browsers fell back to the system font although the shared antd theme already named Noto Sans).
Decided 11-20 (the user's default, via e7): the core ships the interface font (dist/fonts, SIL OFL 1.1) and styles.css declares it
for both applications.

**Climb rows (the user, 2026-11-20, on a cliff's topo listing only "1 · Baía da cruz"):** every row that lists a climb, on a
rock's topos, under "Not on a topo yet" and the climb's own topo, shows its name, grade, description and characteristic
tags, and for a roped climb "bolt condition, gear needed, rope length, etc." (`ClimbRowFacts`: protection, length,
pitches, bolts, quickdraws, rope length, obligatory and aid grade, the gear to bring, seriousness, the latest stated condition
of its bolts, belays and anchors, the latest equipment observation), each with its unverified mark. Roped facts already travel
in `RecordViewV2.children[].roped`. The child's `description`, `characteristics`, `equipment` (information.equipment) and
`pitchCount` are new optional fields; readers before 2.7.0 refuse them (strict children), so the owner sends them only with
`CLIMBING_VIEW_CHILD_DETAILS=on:readers-checked:<who/when>` (default off; `setRecordViewChildDetails`), once RockDB, Rockdev
and Rockdev's saved offline vaults run 2.7.0. The API service receives it through ops/climbing/compose.yaml (the operator
builds no views); it is read at start-up, so a flip takes effect when the API is recreated. No record or change sequence moves
at the flip, and no reader needs a resync: RockDB and Rockdev fetch record views per request (no-store), Rockdev re-saves a
view each time it is opened online and RockDB's saved places refresh on their next download. Rockingest loads no record views
(e7). Live 11-20: 42 of 51 routes carry characteristics, 41 gear notes, 20 a
description; 39 of 135 problems a description.

## Drawn and same-book parkings — 2026-11-20 (2.6.6–2.6.7)

The user, 2026-11-20 ~16:15Z, after ingestion quality checked the 1,025 parking-held climbs against the original pages (none
truly lacked a parking):

1. **A parking the guide only draws** (a P mark or car pictogram on a sketch) is placed by calibrating the drawing against the
   guide's positioned boulders, roads or linked map, delivered at SKETCH precision, and shown marked as approximate. It must
   still be within 25 m of a road or path (`parking_off_road`, 2026-11-19). Approaches are routed from it as from any
   parking: access completion, computed approaches and the terminal pass use its point whatever its precision.
   - The delivery carries the drawing as the position's evidence: `spatial.evidenceIds`, all in the delivery
     (422 `sketch_parking_evidence_required`). The producer states no `parkingEstimate`.
   - The owner marks it: `parkingEstimate {basis: GUIDE_SKETCH, evidenceIds: spatial.evidenceIds}` on every PARKING with a
     point at SKETCH precision, removed once a re-read or an edit places it otherwise. GUIDE_SKETCH pairs only with SKETCH
     precision; GUIDE_TRACE_START and NEARBY_ROAD stay producer-stated at APPROXIMATE. A delivery stating GUIDE_SKETCH is
     refused (owner-issued). Every reader that shows an estimated parking (RockDB's and Rockdev's pins, access cards, the
     Details tag, offline vaults) shows this one with no app change beyond vendoring 2.6.6.
   - Readers before 2.6.6 refuse GUIDE_SKETCH, Rockingest's assembler bundle among them: it parses owner snapshots and
     boundary records with its vendored core's strict schemas. So the owner flag `CLIMBING_SKETCH_PARKINGS` (default `off`,
     read by the API and the operator alike) both refuses a delivery carrying a SKETCH parking (422
     `sketch_parkings_disabled`, before any proof or write) and, from 2.6.7, keeps resolution from issuing GUIDE_SKETCH at
     all (`setSketchParkingEstimates`, off by default and in every app): a SKETCH parking placed any other way, such as a
     raw editor spatial patch, is never marked while off, and a mark issued earlier is removed when the record resolves
     again. e7 sets `on:readers-checked:<who>@<date>` once both apps are live on 2.6.6+, Rockdev web has been live a few days
     (saved offline vaults) and Rockingest's bundle move to core ≥2.6.6 is live (with its parity proof). No SKETCH parking
     existed when 2.6.6 was built.
2. **A parking printed in another excerpt of the same book** serves the climbs whose own pages name it (Purgatório's
   "park P1/P2", printed only on the FHM excerpt's Tapada page). There is no cross-source parking reference: the naming
   source delivers a *served-by* contribution (`servesParkingOnly`, `src/climbing/shared-parking.ts`):
   - under the printed parking's owner id, as its own contribution, with `assertedFields` exactly `['sectorIds']`:
     the sectors its own pages say park there; `sources` is its own entry; its evidence is its own page's words;
   - kind, name, parentId and spatial copy the parking as the owner shows it (they satisfy the branch and approach-start
     checks and are never claims). The branch rule (parentId is the climb's area or region) keeps the sharing inside the
     area; "same book" is Rockingest's rule.
   - The owner adds its sectors to the parking (`sectorIds` = shown value ∪ every served-by contribution's, no conflict) and
     its credit to `sources`. It never resolves any other field. Without the printing source the parking is gone (archived),
     never kept on a copy. Withdrawing the served-by contribution leaves the parking exactly as its printer states it.
   - At accept, a served-by contribution must name a live PARKING another rocksuite source prints, with the shown
     parentId and point: otherwise 409 `DELIVERY_CONFLICT` (it can never create a parking) or `SOURCE_REVISION_CONFLICT`
     (stale copy: re-assemble). When the printer moves the parking, the producer re-assembles the naming climbs, whose
     walks must start on it.
   - Existing data is byte-identical: no served-by contribution existed before 2.6.6. Owner-only; no reader change.

## Routes only on cliffs — 2026-11-20 (2.6.3–2.6.5)

The user, 2026-11-20 14:30Z (via e7, after "a boulder? with trad gear?" on Boulder Azul in Ponta Atlântica): "only
bouldering problems get a physical boulder. trad and sport always are on cliffs". Three rocks Rockingest misread as
BOULDER (Boulder Azul d878a57b, Blocos de Gulliver, Gaivota) held 12 routes. From 2.6.3, every accepted delivery is refused
with 422 `climb_rock_kind_mismatch` when its ROUTE or PITCH sits on a BOULDER. A problem on a cliff stays allowed. The
model's PARENT_KINDS is unchanged, so existing records keep parsing in every strict reader; they are corrected by a re-delivery
of the rock as the same id with kind CLIFF (docs/rocksuite-v2.md). Misread rocks also leave LiDAR learning, which takes
only PRECISE boulders.

From 2.6.4 every other owner write path enforces it too (`routeOnBoulderWrite`, in persistGraph): an editor command, a
merge or a reparenting may not create a route or pitch on a boulder, move one onto a boulder, or turn a rock that holds
routes into a boulder (409 "Routes and pitches belong on a cliff, not a boulder"). Routes already on a misread boulder can
still be edited, and their rock can be corrected to a cliff. Rockdev offers "Add route" only on cliffs (032a79).

From 2.6.5 the import findings report `rock_kind_doubtful` (not holding): a boulder holding routes or pitches, and a cliff
holding only problems (allowed, but usually a misread boulder). `detail` carries `{kind, routes, problems}`. No app reads the
findings enum (032a79) and Rockingest does not parse it (e7), so the code and its emission ship in one owner release.

## Unverified readings: marked, never shown as verified — 2026-11-20 (2.6.0–2.6.2)

The user, 2026-11-20 ~13:15Z ("Hold until marked"): readings Rockingest could not verify (settled review-loop or budget
roots, doubtful facts automatic mode would approve) must not reach the apps as plain values. They wait in Rockingest until
the owner and both apps can mark them, then flow automatically, marked. Design, census and decisions:
[rocksuite-unverified-readings.md](rocksuite-unverified-readings.md) (rockexplorer#142, approved by e7 and 032a79).

What changed:
- **Wire (additive, source-contribution.v2).** A delivered record may carry `unverified: [{field, key?, reason, note?}]`
  beside `assertedFields`. Markable (frozen after ingestion quality's census): `name`, `description`, `grade`,
  `printedLabel`, `characteristics[key]`, `information[key]`, `roped[key]`, `cliff[key]`, `climb[locationHint]`.
  `reason` is `SETTLED_UNREVIEWED` or `DOUBTFUL`; `note` is ≤200 characters, one line. Rules refusals (422
  `climb_rules_refused`): `unverified_field_not_markable`, `unverified_field_not_stated`, `unverified_path_repeated`,
  `unverified_whereabouts` (a whereabouts text with no other whereabouts is a whole-record doubt and stays held). Geometry,
  position and identity are never markable.
- **Record (owner-issued).** `record.verification.unverified[]` names each SHOWN value that is an unverified reading, with
  its reason, sources, since when and note (`deriveVerification`, called from `resolveRecordState`). A path is not marked
  when another reading is shown, an independent contribution states the same value unmarked, a person corrected the field,
  a person confirmed exactly this value, or votes decide the grade or quality. Sources and editors cannot state it.
  The stored contribution keeps when the owner first received each mark (`since`), across re-deliveries.
- **CONFIRM** (`rocksuite.editor-command.v2`): `{operation:'CONFIRM', id, expectedRevision, paths}`. It binds a
  confirmation to the shown value's hash (`sha256Hex(canonicalValue(value))`, synchronous, identical in the browser and
  the owner). It lapses when a source later delivers another value, and it never freezes the value. Permission
  `rockdev.curate`; online only. Grades and quality, which people cannot correct, are cleared this way, by a re-delivery
  without the mark, or by a vote consensus.
- **Presentation (core).** `fieldVerification(record, field, key?)` decides, and `<UnverifiedTag/>` shows "Unverified" /
  "Não verificado" with the reason as its tooltip. Core shows it beside a marked name and grade (record header, list rows,
  listed children), description, ratings, characteristics, information, roped and cliff details, approach and parking
  cards, and the whereabouts text. `<UnverifiedSummary/>` opens the details ("Alguns dados não estão verificados: …"), and
  `<UnverifiedNotes/>` lists the reasons and the producer's note in the sources. A map label whose name is marked reads
  "<name> · Não verificado".
- **Adapters.** Map `item.details.unverifiedName` to the place's `unverifiedName`, and `item.details.verification` to the
  list node's `verification`. From 2.6.1 (032a79's review) core fills them for the editor too: the editor browse node
  carries `verification` (Rockdev list rows), the editor place carries `unverifiedName` (Rockdev map labels). Access
  lines and parking markers take `unverifiedName` (from the approach's or parking's details), and their map label or
  caption reads "<name> · Não verificado", before any obsolete or ends-short suffix. From 2.6.2, Rockdev's access projection (V3) carries them too:
  `ApproachRecordV3.unverifiedName`, each path's `verification` (its owner approach record's marks: name, notes,
  characteristics), the parking record's `verification` and the unmapped access entries' `verification`. Any app-owned display of a markable value uses `fieldVerification` and `UnverifiedTag`.
  Rockdev's editor sends CONFIRM (unavailable offline).
- **Owner.** `CLIMBING_UNVERIFIED_READINGS` is off by default. While off, a delivery carrying `unverified` is refused with 422
  `unverified_readings_disabled` before any proof or write, so Rockingest keeps holding it. It switches on as
  `on:readers-checked:<who>@<time>` once every reader runs 2.6.0: RockDB relay and catalog, Rockdev replica, offline
  vaults and editor, and the Rockingest assembler bundle. Rockdev web must have been live a few days first, for saved
  offline vaults. The operator `unverified-audit` (read-only) checks stored marks against the rules and a marking source,
  counts them by path, reason and source, and exits 1 on a mismatch.

## Approach borders: drawn only as stored, audited — 2026-11-20 (2.5.1)

The user, via e7, on Ponta Atlântica (RockDB, 2026-11-20): "these approaches doesnt seem to have been duely verified". A
read-only audit of every live approach against its sector's current outline found:
- all 10 walks that cross the outline cut at the border, as presented;
- all 10 finished walks (EXTENDED) ending on it;
- 3 walks that stop short (UNREACHED: 170, 275 and 416 m) drawn with no explanation;
- 1 walk lying inside its sector (STARTS_INSIDE) drawn as an approach.
The 22–246 m "inside" figures first reported were the delivered segments, not what core draws. The producer causes (retired
facts whose withdrawals never arrived, map legs delivered as approaches) are Rockingest's (trains 9 and 10).

What changed:
- **A walk that starts inside its sector is not drawn** (`presentApproachSections`). Its card says "Starts inside the sector:
  not drawn on the map" and "Reported to the source for correction" (`approach_starts_inside_sector`).
- **A stored cut that does not land on the drawn walk draws nothing.** It never falls back to the whole walk, which would run
  past the border; the audit reports it.
- **A walk that stops short is drawn as delivered and says so.** The user's rule of 2026-11-10 stands: no presentation-only
  straight connector, and beyond the plausibility bound a finding, not a line. The explorer item carries `endsShortMetres`. A
  map line given it (`ExplorerApproachLine.endsShortMetres`, label from `AccessActions.endsShortLabel`) reads "<name> · Ends N m
  short of the sector". The card shows the same, with "Reported to the source for correction" (`approach_border_unreached`).
- **One walk.** `segmentWalk(segment)` (its sections joined, else its line) is what the terminal planner cuts, what the graph's
  continuity check reads and what the presentation draws. The model already requires sections to reproduce the line; this
  keeps them from ever diverging.
- **Border audit.** `approachBorderCheck(coordinates, outline)` (core) checks that a drawn walk starts outside its sector,
  never enters it before its end, and ends on the outline. The owner's operator `approach-border-audit` (read-only, one
  snapshot) runs it over every drawn approach. It exits 1 on any failure: a cut that misses, an end against an older outline,
  or a walk entering early or ending off the border without a stored gap. It lists the known ends-short walks and the walks
  not drawn.
- **Adapters.** To label a short line, pass `endsShortMetres` from `item.details` into the access line, and a translated
  `endsShortLabel` ("Ends {metres} m short of the sector").

## Approach display: paint order and the computed values on every card — 2026-11-20 (2.4.5)

Found by the browser check after the derivations flip (e7, 2026-11-20, Praia da Aroeira and Arribas Direitas):
- On a stretch two walks share, Rockdev painted the non-preferred (purple) walk over the preferred (orange) one.
- Every access card on the sector's "Parking and approach" tab showed "Not recorded", with no measured value, no "Computed"
  label and no preferred marker.

What changed:
- **Paint order is core's.** Every access layer paints in source order. `orderedAccessLines` (exported from the package
  root) sorts obsolete walks first and the preferred last, whatever order an adapter supplies; lines of one rank keep the
  adapter's order. The labels get a `symbol-sort-key`, so the preferred approach's name is placed first. An adapter that
  draws access lines elsewhere (Rockdev's 3D view) uses the same function.
- **One function for an approach's values.** `approachDerived(record)` (`climbing/approach-display.ts`) feeds the explorer
  item, the approach's own record view and each access card.
  - Distance: source-stated, then the owner's measurement, then the producer's estimate, then the drawn line.
  - Steepness and safety: the owner's stars where no person, source or producer rating says otherwise.
  - `computed`: the keys measured from the walk and the terrain. Only those carry "Computed", so a producer's estimate is not
    labelled computed.
  - `walk`: walking time (Tobler), elevation gain and loss.
- **The cards.** `AccessCard` takes `preferred` (`shownPreferred(record)`, so never an obsolete approach), shown as a
  "Preferred approach" tag and an orange top border. `ApproachWalkSummary` shows the walking time and elevation, labelled
  "Computed". `ClimbingInformation` takes the `computed` key set.
- **Rollout.** A package-only release: no owner, schema or contract change. The apps vendor the tgz.

## Obsolete records: shown, marked, awaiting an update — 2026-11-19 (2.4.3)

The user, on 2026-11-19, with Monte Rodel's "Place P2" (a raw-fact-pipeline parking 50 m into the forest): "we need to make relevant new code releases automatically retire obsolete records so this doesnt happen again", then "dont hide them until redelivery. until then make them clearly render in the rockexplorer ui that they're retired, awaiting to be updated", and "obsolete is the better word, retired sounds better for when they are really removed from the UI".

- **Terms.** OBSOLETE: still shown, clearly marked, awaiting an update from its producer. RETIRED: removed from the UI (a withdrawal or an archive). Being obsolete never hides a record.
- **`record.obsolete`** (`ObsoleteSchema`: `reason`, `since`, `sourceIds`, and for a producer update `producerGeneration` and `detail`) is owner-written. A contribution or a person's edit cannot state it (`EditableRecordFieldsSchema` omits it), and an archived record never carries it. A person's own record (`createdByHuman`) is never obsolete. Person edits stay, and the record is still marked.
- **LEGACY_PIPELINE** (automatic, no operator step). The `obsolete-records` pass runs a minute after start, then every ten minutes when anything was written. It marks a record when every active contribution comes from the retired pipeline (`LEGACY_CONTRIBUTION_PREFIXES`) and no current delivery uses it: the record is in no UPSERT climb head's `context_ids`, references included. The mark is kept in `derivations.obsolete`. Resolution drops it the moment any current contribution arrives, and the next pass clears the derivation. It persists like that pipeline's withdrawals (`SOURCE_WITHDRAWAL`, actor `service:rockexplorer:obsolete-records`): no grouping, hierarchy or ancestry work. On 2026-11-19 it marks 591 records: 320 boulders, 87 places, 78 approaches, 59 sectors, 30 parkings, 13 areas and 4 regions.
- **PRODUCER_UPDATE** (`rocksuite.climb-obsolete.v1`, [contract](rocksuite-climb-obsolete.md)). The producer announces the climbs a release changes. The owner marks the active `rocksuite:<source>:<id>` contribution of each climb and of every record in its head's context (`state.producerMarks`). Each (source, climb, generation) applies once, ever. The climb's next delivery answers it: a record the delivery carries is current again, even unchanged, and the climb leaves every mark it made.
- **Presentation, the same in both apps.**
  - An obsolete marker is faded and wears a grey clock badge; an obsolete outline is grey and solid.
  - An obsolete parking or approach is grey, labelled "Obsolete" and never drawn as preferred (inside `shownPreferred`). That keeps it distinct from current colours and from dashed "Unverified" connectors.
  - Details and access cards show "Obsolete: awaiting an update from <source>", with the reason and the date.
  - The legend has an "Obsolete records" section with a "Show obsolete records" switch. It is on by default and kept per device.
  - Children inherit nothing: each record is marked only when it is obsolete itself.
- **Readers first, then writers.** Both apps and Rockingest parse owner records strictly, so the owner writes nothing until `CLIMBING_OBSOLETE_RECORDS=on:readers-checked:<who>@<date>`. The notice route answers 503 `obsolete_records_disabled` until then, and any other non-`off` value refuses to start. The flip check:
  1. RockDB and Rockdev are live on a vendored core ≥ 2.4.3 (`vendor/rockexplorer/release.json` and the running images' labels);
  2. Rockingest's engine schema copy accepts `record.obsolete` and `state.producerMarks` (e7 confirms the engine release);
  3. preview the pass with the operator, `obsolete-records preview` (it writes nothing), and compare its counts with the expected set;
  4. set `CLIMBING_OBSOLETE_RECORDS` in `/etc/topomare/rockexplorer-climbing/runtime.env` (compose passes it to the API, default `off`), recreate the owner API from the same release, and confirm `climbing-obsolete-records` in its log and the marks in both apps' browsers (Monte Rodel P2 and its text approaches).
- **Rollout.** Core and owner, no migration. RockDB relays `/v1/climbing/climb-obsolete-notices` in its vendoring release.

## Imported approaches end on the current sector border — 2026-11-19 (2.4.2)

The user, on 2026-11-19, with Arribas Direitas: "approaches are supposed to end at the sector's border, even as the sector's border changes over time (recalculating and adjusting when necessary)". This repeats the 2026-11-10 rule, which covers imported approaches too, and supersedes the 2026-11-18 skip, under which the terminal pass never touched an approach Rockingest delivered. As a result, every imported approach created since then was drawn in full into its sector: 6 of 13 live ones, among them Acesso Penedo do Boi, with 31 of its 300 vertices inside.

- **Owner pass** (`planApproachTerminals`, the same event-driven schedule). An imported walk keeps its delivered segments and classification; the owner stores only its end, as `derivations.approachTerminal`, against the CURRENT published outline:
  - crossing the outline: cut at the first crossing (geometry removed, none added);
  - on the border: as it is;
  - short of the border: only Valhalla's path reaches it, under rule v4, and never a Rockdev trail or the pinned-network search. A ROUTED leg becomes a generated extension carrying its ROUTE comparison (drawn as a walking path via Valhalla). A definite NO_ROUTE is bridged by a dashed `ESTIMATED_CONNECTOR`, labelled "Unverified", up to `IMPORTED_ESTIMATED_CONNECTOR_METRES` (150 m). Beyond that, outside coverage, or with a route longer than the terminal bound, the end stays short and gets a finding (`NO_ROUTE_BEYOND_BOUND`, `OUTSIDE_COVERAGE`, `ROUTE_TOO_LONG`);
  - starting inside: a finding.
- **Valhalla proofs.** The owner requests them under its own source identity (`OWNER_TERMINAL_EVIDENCE_SOURCE`); a producer's source id need not be a UUID. While Valhalla is unavailable the end is deferred: nothing is written, and the watermark does not advance, so the next pass retries it. When the outline and the gap match the stored end, the pass asks Valhalla nothing and rewrites no proof.
- **Presentation.** A free extension's edges take that segment's own comparison kind, so the NO_ROUTE bridge is unverified. Rockdev-drawn free steps carry no comparison and are unchanged.
- **Interim preferred rule** (user, Praia da Aroeira: "the prefered approach being used completely errouneously"). `shownPreferred` draws no preferred line for a producer ranking marked `uncertain`, until the owner's own preference derivation decides. It is used by the explorer view and the access projection.
- **Rollout.** Operator `approach-terminals preview` (entries carry `imported`, `finding` and `before`), reviewed before apply. Owner-only release, no migration.

## Rockdev maintenance trail updates reach the owner — 2026-11-19 (2.5.0)

`ClimbingClient.updateTrailSections` posts `/internal/v1/climbing/trail-sections` with only the Rockdev cache's maintenance bearer, like `discovery-origins`. The owner's `rockdevMaintenance` guard has accepted that since b00fb3d (2026-11-18), but the client's no-credential allowlist omitted the path. As a result, every call failed locally with 401 `authorization_required` before reaching the owner.

On 2026-11-19 a pending update stopped rockdev-api starting. Rockdev f52d2b67 now keeps such deliveries from failing start-up, and its 4 queued updates (Rockingest PATH_SEGMENTs from that day's approach redeliveries) deliver once both apps run 2.5.0. Other credential-less writes still fail locally. There is no contract, schema or server change; release order is free.

## Container opens keep their whole branch open — 2026-11-19 (2.4.0)

The user reported, on 2026-11-19, that in both RockDB and Rockdev, opening a sector zoomed out to fit its parking and approach (as intended), and then the parking, approach and sector all stopped rendering. Cabo da Roca › Farol Sul › Arribas Direitas showed it. Each container's outline is a few metres around its one positioned climb, and the only parking (Espinhaço) lies ~950 m east. The camera framed sector and parking at z16. A container opens only at its own fit step, and containers open from the top down. Farol Sul opens at z19 and Cabo da Roca at z18.25, so the region stayed a closed marker and hid everything inside it, access included.

Rockexplorer now owns the whole decision; adapters only say which place is selected.

- **Opening boxes roll up the place tree (owner).** `ClimbingExplorerIndex` gives every REGION, AREA, SECTOR and CLIFF an opening box: its outline, a sector's active linked parkings (`parkingBounds`), and the boxes of all its child containers. The box is published as `details.openingBounds` only when it reaches past the record's own outline. Editor places carry it through `placeOpeningFields`, and RockDB reads explorer items with the same function. A parent's box always holds its children's, so a parent's opening step is never closer than a child's: wherever a sector opens, its area and region are open too.
- **One box for every camera.** `containerOpeningBounds` (outline ∪ `parkingBounds` ∪ `openingBounds`) is the frame for natural opening, selection (`placeSelection`/`containerSelection`) and the Approaches action (`accessSelection`). Adapters no longer pass parking or approach points. RockDB used to add its own catalogue parkings, which could push the frame past the opening step. `accessFramePoints`, `includeAccessBounds` and the 3 km access reach are gone, and `AccessCameraRequest` has no `points`.
- **The desktop side panel.** `mapPanelRightInset(element)` measures the open `[data-explorer-panel-host]` over the map's right edge; it is 0 on phones, which use a bottom sheet. Container opens keep the zoom the opening rule uses, which is the whole map width, and only pan: MapLibre through the ease offset, Google and 3D through `containerCamera` with `screen.rightInset` (`panelClearCenter`, bearing-aware). Opening thresholds deliberately ignore the panel, so closing it never closes what is on screen. At an opening step the frame fills at most 71% of the map width, so it clears the standard panel (352 px plus its 12 px margin) on maps wider than ~1240 px.
- **The phone bottom sheet.** On compact layouts, `mapPanelBottomInset(element)` reads the open panel host's `data-sheet-detent` and turns it into the map's covered height with `mapSheetInset` (the sheet's target detent through `sheetHeight`, not its animated size). `mapContainerScreen`, `mapHierarchyViewport`, `framing` and `exploreMapNode` use it whenever an app passes no `bottomInset`, and `MapView` watches the panel host so opening, closing or dragging the sheet recomputes what is open. Before, RockDB passed nothing, so its phone container opens ignored the sheet, while Rockdev passed its own formula. Now RockDB passes nothing and gets the measured inset, and Rockdev's `mapBottomInset` (still used by its Google and 3D maps) comes from `mapSheetInset`, so both apps open containers above the sheet identically. On phones the sheet does count in the opening thresholds, unlike the desktop panel. Panning alone cannot clear a sheet covering up to half the screen, and the camera and the opening rule must see the same screen.
- **Release order.** `ClimbingEditorPlaceSchema` is strict, so live Rockdev rejects `openingBounds` until it runs 2.4.0. Release RockDB and Rockdev with the 2.4.0 package first, then the owner.

The 2026-11-10 entry below is superseded where it describes adapter-supplied access points.

## Original guide maps on a place's Overview — 2026-11-10 (1.13.40)

Shared presentation only, on top of owner schema 14 (1.13.39). There is no owner API or schema change.

- `sourceMapViews(media, url)` turns a record's SOURCE_MAP references into one view per map: the figure (the cropped map), or the page when the map fills it, with its full page, citation and order. A map without its PAGE reference is not shown.
- `SourceMaps` renders them read-only, for an Overview tab: the figure with its citation, the full printed page in the image viewer (zoom and pan), and a named "Full page" control for phones. With no maps it renders nothing.
- Each place shows only its own maps (user, 2026-11-10). The consumer passes the place's own media and the byte URL of each reference: RockDB reads its own CATALOG store, and Rockdev reads `GET /v1/rockdev-projections/source-maps/:assetId/:sha256` from RockDB.

## Explorer media names guide maps — 2026-11-10 (1.13.41)

`ExplorerMedia` (the input of `orderedExplorerMedia` and `presentationForMedia`) now includes kind SOURCE_MAP, as explorer items have since 1.13.39. A consumer passing an item's media to these helpers typechecks again. A guide map is ordered after topos and never has a topo presentation. There is no runtime or schema change.

## Topo lists show each variant after its main problem — 2026-11-10 (1.13.53)

Shared presentation only. There is no owner API or schema change.

- `TopoViewer` orders its problem rows with `groupProblemVariants`. A problem passed with `variantOfId` (`TopoProblemDetails.variantOfId`) is listed right after its main problem.
- A variant with no route on that topo is tagged "Variant · No line of its own". This matches Rockdev D12b-3; the user checked it on Karma da Serra and its stand start.
- Lists without variants are unchanged, and a variant whose main problem is not on the topo keeps its place.


### Approach endpoint hooks (1.13.54)

The owner may store `approachTerminal.start` to join the parking directly to a point on an authored segment. It may also store a tail `cut` together with `extensionId`: the generated extension starts at that retained authored point. These metadata trims remove short head hooks and extensions that double back, while preserving every authored segment coordinate. Free joins remain bounded to 40 m; the bounded endpoint search does not flatten longer trail curvature. A shortened end stops at its first sector-outline crossing, including concave outlines. Readers ignore stale trims and detached extensions until the owner recomputes them. When a person edits a cut-attached extension, `adoptedJoins` retains that attachment without changing authored geometry; a later boundary move creates a distinct generated extension and preserves the edited segment.

Deploy RockDB and Rockdev readers from the same immutable 1.13.54 package before the owner writes this optional metadata. Regenerate and verify exported schemas in each consumer, including platform's rockdev-cache; Rockingest's source-claim schemas do not contain owner terminal records and remain unchanged. Validate the owner plan in a rolled-back transaction before applying it; unchanged records remain unwritten.

## Roped climbing (1.14.0, schema 15)

The owner now distinguishes CLIFF, ROUTE and PITCH. A cliff belongs to a sector; a route belongs to a sector or cliff; a pitch belongs to a route. Protection (sport, trad, mixed or unknown) is independent of pitch count. Routes retain ordered pitch references, shared variant pitches, stable belays, walking approaches and distinct walking/rappel descent steps. Incomplete sequences never imply a complete route grade or length. Hidden references are removed before counts, derivation, export and offline snapshots.

Boulder grades remain Font. Roped grades retain the original system, text and qualifiers, with the versioned UIAA table 1d conversion producing a French range. Sorting and filtering use its lower bound. British adjectival grades stay separate from technical difficulty, and unconvertible source grades remain visible. Equipment observations are dated reports, not guarantees.

Schema 15 adds parent and projection-reference validation without rewriting historical records. `previewLegacyRopedRecords` and `reviewedLegacyRopedBatch` support deliberate, revision-checked reclassification of legacy PROBLEM records with explicit route/pitch source kinds. A reviewer must supply the correct parent and original grade; names never trigger conversion. Existing identities, aliases and evidence remain intact.

Rollout: install the same immutable 1.14.0 artifact in Rockdev and RockDB readers first, then migrate/activate owner schema 15 and enable producer/editor writes. Old cached clients must upgrade before reading typed topo V2 or the new climbing kinds. Candidate source schemas are generated from this owner and pinned by Rockingest. Roll back writers before readers; retain original source claims and release artifacts.

### Source credits

Explorer source credits identify the guidebook, including its title, guide and
edition when retained. RockDev creations credit RockDev; a guidebook record that
a person edits credits both the guidebook and RockDev. Current contributions and
retained withdrawn contributions preserve the document origin without restoring
withdrawn facts. The owner projects these references separately from the current
record fields.

Human creation and actual editor changes in immutable owner history establish
RockDev credit. Approval-only imports, provider synchronization, automatic
maintenance and inherited publication changes do not. Explicit human-edit markers
in retained pre-cutover exports preserve existing hybrids. A later source update
or a reset of an edited value does not erase recorded authorship. Both consumers
render the same shared source-credit function; legacy downloaded document
references remain readable.

Imported line overlays require CLEANED or ALREADY_CLEAN preparation bound to the
exact photograph digest. Preserved originals, missing verdicts and stale proofs
remain visible as source photos without another line layer. An already rendered
topo never receives the raw source overlay. The authenticated intake and native
RockDev topo adapter enforce the same accepted outcomes for new imports; historical
records remain readable.
