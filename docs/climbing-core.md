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

The climbing database/store is a separately tested foundation for revisions,
aliases, contributions, human corrections and audience-filtered changes. It has
no public HTTP entrypoint. Platform authorization, production backfill/comparison,
complete legacy record coverage, merge handling and switching application reads
and writes remain required before the core becomes authoritative. The new editor
action creates one approach per sector while sharing segments; enforcing that
rule for historical and offline writes is still part of the authority migration.

### Verification on the migration branch

- Shared package: 307 unit tests; browser parity and composition fixtures pass.
- Core storage: six PostgreSQL transaction tests, plus 22 core/area-learning tests.
- Rockdev: 248 contract tests and 817 API unit tests pass; 14 environment-dependent
  tests are skipped by that unit command. API and web typechecks pass. The web
  typecheck needs a 3 GiB Node heap for this checkout.
- RockDB: 87 contract tests, 92 API unit tests and all workspace typechecks pass.
- Ingestion: 18 generated-schema, access-reading and delivery-contract tests pass
  in an isolated container.
- Disposable PostGIS: all 366 migration files through `361_area_learning_evidence`
  apply to an empty database with the repository's synthetic historical boundary
  fixture. Replaying the migration runner applies zero files. Four learning
  workflow tests and all 19 source-import workflow tests pass.
- Frontend regression checks cover offline journals, shared approach drafts and
  Portuguese UI messages. Both consumers use an identical package checksum.

Production images, live backfill parity, full RockDB database integration and
rebuilt-image smoke tests are not qualified by these development checks. No
production deployment or authority cutover has occurred.
