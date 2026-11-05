# One climbing system

Accepted direction, 2026-11-05: Rockexplorer owns the climbing records and their
rules. Rockdev edits those records, RockDB reads them, and Rockingest contributes
source evidence. Geography remains a separate Rockexplorer service. Platform
continues to own identity and authorization.

## Invariants

- An object has one permanent identity. Existing source, development, publication,
  media, logbook and offline identities remain resolvable aliases. Publishing
  changes visibility; it does not create a second object.
- Source observations are immutable claims, not authoritative overwrites. Human
  corrections survive subsequent imports. Retractions remove their evidence and
  derived values without erasing independent evidence or human work.
- The core resolves names, parents, geometry, precision, development stage,
  characteristics, parking and approaches once. Applications use those results.
  Ingestion validates structured claims against the same definitions.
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
- Visibility and authorization are enforced before aggregation, parent traversal,
  counts, search and export. The editor may see authorized drafts that a viewer
  cannot; it must never silently manufacture a different published record.

## Migration and verification

The migration preserves the running applications until an independently checked
backfill agrees with existing authorized reads. A successful package build is
not an ownership cutover. A release must record the exact migration, old and new
images, backfill counts and aliases, comparison results, and rollback boundary.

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

Work starts from Rockexplorer a8163d74, Rockdev db498677, RockDB ef218fcb,
Rockingest 69c67d95 and Platform 1a101918. The stopped Claude checkouts were clean.
Production ingestion was still 6bc7d45d; its access-reading change was not live.
Changes are being prepared on `feat/rockexplorer-core-20261105` in these five
repositories. No core authority switch has been performed.

### Prepared implementation

The shared package now owns characteristics, approved source-fact envelopes,
structured access claims, learning eligibility and bounded area-bag learning.
Rockdev and RockDB re-export those definitions for existing callers and pin the
same 1.7.0 artifact. Rockingest validates its structured claims using generated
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

### Backfill qualification in progress

The operator accepts private, repeatable-read NDJSON exports produced by each
owner's `scripts/export-climbing-core.sql`. `convert`, `plan`, `backfill` and
`compare` preserve every exported row and checksum, validate the full relationship
closure, and require the reviewed snapshot hash. Supporting assets retain their
own provenance without acquiring an invented climbing identity. Recorded aliases
take precedence over retired bindings; a former container converted to a landmark
keeps its identity without absorbing its former containing area. Drawn and
undrawn versions of the same problem preserve both histories under one ID.

An initial disposable restore accounted for 4,062 identities, 14,741 aliases and
109,464 original rows. Comparison against 3,248 current viewer items found no
parent or media mismatches among resolved records. It exposed lost source display
positions, legacy fallback route names and missing visibility for shared approach
segments; the converter now addresses those cases. The corrected full comparison
and a fresh synchronized export remain release gates. Five existing low cliffs
also retain their actual subtype instead of the legacy viewer's generic boulder
label. No production climbing database has been populated or made authoritative.

Current checks: 319 shared/service unit tests pass (29 environment-dependent
tests skipped in that command), both browser fixtures pass, and all 11 isolated
PostgreSQL core tests pass. Platform's 35 authorization/route-isolation tests and
API typecheck pass. Application release builds are underway from Rockdev
`f66e59a7`, RockDB `5809408` and ingestion `e931868b`; Platform authorization is
committed as `3e17c16e`.

Before builds, exact unused, unshared BuildKit cache records were removed under
the host storage lock. This reclaimed 81,601,601,536 bytes (76 GiB) on strongsidecar's
hot SSD. The platform-owned cleanup receipt is
`/var/lib/topomare/storage-reclamation/rx-cutover-20261105/buildkit-cache.json`.
Service images, persistent data, releases and the shared builder were preserved.

### Verification on the migration branch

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

Live backfill parity and application production releases are not qualified by
these development checks. No application deployment or authority cutover has
occurred.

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

After verification, both disposable PostGIS containers, all six validation
images, the task builder and its volume/cache, remote staging, temporary
credentials, local task npm cache, installed test dependencies and task build
outputs were removed. Existing shared images, the shared builder/cache,
production services and persistent data were preserved. The implementation
commits are Rockdev `a41c64e9`, RockDB `d566531`, Rockingest `e931868b` and
Platform `effe9265`, on the migration branch recorded above.
