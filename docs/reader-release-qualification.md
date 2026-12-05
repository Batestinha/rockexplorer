# Reader release qualification

Dispatch **Qualify pinned reader release** from a reviewed workflow revision after the shared package and both consumer pins exist. Supply the published Rockexplorer commit and actual tarball SHA-256, full RockDB and RockDev commits, and the reviewed RockDev public build values listed below. The three repositories are public. The workflow uses read-only repository access, exact checkouts, and synthetic loopback HTTP. It requires no deployment credentials or production sessions.

Dispatch only after the workflow is present on the default branch. From a workstation with read access to the completed run and permission to dispatch the approved workflow, use `gh workflow run reader-release-qualification.yml --repo Batestinha/rockexplorer --ref "$workflow_ref" -f rockexplorer_commit="$owner_commit" -f rockexplorer_package_sha256="$package_sha256" -f rockdb_commit="$rockdb_commit" -f rockdev_commit="$rockdev_commit" -f rockdev_public_build_inputs="$(cat "$reviewed_public_json")"`. The operator retrieves the output from that exact successful run ID and attempt.

The dispatch takes these public RockDev variables as a JSON object.

- `VITE_DRAWPILE_EXTAUTH_GROUP`
- `VITE_ROCKDEV_MERGIN_URL`
- `VITE_ROCKDEV_DRAWPILE_CLIENT_URL`
- `VITE_ROCKDEV_CATALOG_REVIEW_URL_TEMPLATE`
- `VITE_ROCKDEV_MAP_TILE_URL_TEMPLATE`
- `VITE_ROCKDEV_MAP_TILE_ATTRIBUTION`
- `VITE_ROCKDEV_MAP_PMTILES_URL`
- `VITE_ROCKDEV_MAP_SOURCE_VERSION`

The workflow enables shared approaches, the Drawpile modal and offline field support. It verifies the package bytes, publisher tree and workspace lock entries, including RockDev’s dormant Drawpile export workspace. It uses RockDev’s optimized release Vite config and normal release validators. RockDB uses its normal web and API build, including the print-map bundle. The browser test exercises both built apps in Chromium at desktop and mobile sizes. It checks the marked association and its reason, the independent cliff pin, the absence of a route pin and stale ink, the verified sibling photo, and the hidden legacy review.

## From a passing run to images

The workflow uploads `qualified-reader-<run>-<attempt>` only after all checks pass. The receipt binds the checked-out commits and trees, the shared package SHA-256 and SRI, the public build inputs, the browser report hash, and each tar archive’s byte count and hash. The compiled web tree hashes must agree before and after the browser tests. Retain the successful Actions run, its artifact digest, and the internal receipt hash with the deployment record. Verify these and all six role archive hashes before extracting or accepting any overlay.

A deployment owner can assemble six source-bound thin roles with `scripts/reader-release/Dockerfile.qualified-overlays`. Use a new private context and extract the verified archives into `rockdb-api/`, `rockdb-operator/`, `rockdb-web/`, `rockdev-api/`, `rockdev-web/` and `rockdev-drawpile-revision/` within it. Supply the exact `ops/images/nginx.conf` from the receipt’s RockDB commit under `rockdb-web-config/`. Place the RockDev commit’s `ops/images/nginx.conf`, `nginx-isolation-headers.inc` and `explorer-provider.nginx.conf` under `rockdev-web-config/`. Copy the Dockerfile into this context. Supply the retained live base digest for each of the six named roles, exact source-and-package labels from the receipt, the matching role archive digest, and the receipt’s public Mergin URL. The RockDB API overlay assumes the retained runtime and native dependencies from the existing supported API overlay. If its runtime dependencies differ outside the reused application-release overlay inputs, use the normal API role build with reviewed base images.

On strongsidecar the deployment owner uses the board and pressure guard, the shared guarded builder, and digest-pinned images. The thin recipe copies emitted files and checks them in the existing runtime images, so the host avoids npm, TypeScript and Vite. Validate the real digest-only Compose file with each application’s production validator before activation. Capture role digest, startup and readiness receipts. Retain the prior role digests for rollback. Unchanged database, operator, media and outbox worker roles can keep their independently attested running digests. The Drawpile native protocol tests execute from their owning workspace, and the revision role is independently pinned. The Catalog operator archive is required with the API and web archive; do not silently retain an incompatible operator when those reader/package inputs change.

Keep new marked delivery off until both compatible readers and the owner pass production acceptance. During rollback, stop new marked delivery first and retain a compatible reader for already published values until the owner’s compatibility projections are verified.

## Rules 9 (shared package 2.15 and later)

The same workflow first exercises the original marked-record case and writes
its four browser results to browser/report.json. It then independently
exercises the pending source-assessment case and writes its four results to
pending-source-browser/report.json. Both use the unchanged exact optimized
RockDB and RockDev web trees. The second case checks separate location and
sector-map status, a named cliff without an invented marker, a verified
drawing, an adjacent record without borrowed location processing and
independent original map/parking visibility.

The receipt sealer requires both exact report rosters for a 2.15 or later
shared reader. It retains their separate hashes and byte counts; a passing
marked-only or pending-only report cannot seal this release. An older 2.14
reader retains its original marked-only qualification contract. No new
producer write is enabled by this workflow.

### Marked source grade reader gate (2.15.2 and later)

In addition to the existing marked placement, per-photo pending line, and
pending source assessment checks, the same immutable consumer builds must
complete a separate four-case browser report under marked-grade-browser:
RockDB and RockDev, desktop and phone. It uses the actual installed shared
package's ordinary owner read DTO fixture and both optimized web bundles.
The fixture has an explicitly provisional source grade with its original
and approximate French conversion, two pitches, a verified unmarked
neighbour, and an independent established community consensus whose old
source baseline retains its own mark. It asserts the grade reason beside
the grade in compact rows, source conversion, and its marked pitch (not
an unrelated verified pitch), separate source-vs-community readings,
and existing cliff coordinates with no invented route point. The actual
RockDev editor is opened through its normal authoring panel and owner read
endpoints; the grade and conversion have their marks and no edit command
is sent. RockDB has no editor role. Its actual roped guide PDF/HTML export
renderer and community grade paths also run targeted API/client tests.
No synthetic read DTO is an owner-admission or genuine guide-delivery
receipt.

For package 2.15.2 and later, seal rejects missing/partial/old grade reports
and records the new markedGradeBrowser artifact SHA/size in receipt.json,
alongside pendingSourceAssessmentBrowser, original marked browser receipt,
typed reader source commits, package pin and six tested runtime overlays.
The release operator must verify all three report hashes, exact accepted
assets and successful pinned hosted run. Old 2.15.1/2.14 qualification
remains readable as its previously limited evidence, never as a newer
grade gate. Enabling a writer remains separate and requires a genuine
already-scoped ordinary marked-grade receipt and independent current public
readback; the new CI alone is insufficient.

### Pending map positive control on mobile

The pending-source browser check must actively observe an existing,
independently positioned owner rock before crediting the negative cliff and
route pin assertions. Opening a legitimately unlocated record can leave the
camera near independently known access/parking, and the positive control may
therefore lie outside a mobile viewport. The failed hosted run 47479815387
recorded both 390×844 mobile maps at zoom 17 and longitude -9.093, while the
fixture's existing owner boulder is at -9.09. This is about 559 CSS map pixels
apart at that zoom, outside the available horizontal viewport; both desktop
cases passed.

The driver first inspects the actual mounted map and refuses any cliff/route
feature already present. If the existing rock is outside the active camera,
it performs a normal map camera move to that exact existing owner point,
retaining the selected pending route, original source data and zoom. It waits
for the genuine mounted map source, requires exactly the known rock's original
point within the current viewport, and refuses either forbidden feature at
every inspected step. The pending route status must still be present after
the camera move. Empty, missing, off-viewport, duplicate or wrong-coordinate
positive data never receives credit. This changes test navigation, not
application behavior or the fixture's owner locations.


The 2.15.2 grade-fixture workflow regression in actual hosted run 47502746076
removed that accepted control, yielding the same two empty mobile sources at
zoom 17 (camera longitude −9.093; latitude 38.4391134). Both desktop pending
cases and all original-marked cases passed. The combined qualification restores
the independently verified 2.15.1 control from 238c6dbc, alongside the new
grade-mark assertions. Hosted setup now runs the independent control's
negative tests before browser execution, and the receipt sealer explicitly
requires the positive viewport/coordinate witness from every pending case.
No pin is substituted or inserted:
the same known owner point must be visible in the real mounted source, and
the absent cliff/route and all pending marks must stay truthful.

### 2.15.2 RockDev grade editor control

The hosted 47504107862 diagnostics confirmed both RockDB grade cases and the
entire pending-source suite. In the two RockDev cases the optimized editor
showed the imported grade, the visible `Grade · Unverified` label, the
independent rendered French equivalent and its `Source grade · Unverified`
mark. The test, however, matched any ancestor with a class containing
`ant-form-item`, stopping at the inner `ant-form-item-control-input-content`
that intentionally does not contain the label. The exact Ant Form.Item class
token now scopes the associated label; both marks must be visible, carry the
same independent uncertainty note, and be bound to the exact actual input and
adjacent rendered conversion. Missing/hidden or unrelated field marks remain
failures. A separate Chromium DOM control demonstrates the prefix trap and
negative controls; no production rendering or mark is changed.


### Documentary source readers (2.15.3)
In addition to prior marked, pending source assessment and marked-grade
controls, the seal requires a fourth separate Chromium report for both
optimized apps on desktop and mobile. The ordinary owner projection fixture
contains a typed documentary photo with source/evidence identity and original
caption/credit, a different current verified photo topo, a held source line
whose stale artwork must not be exposed, and a legacy attributed photo
without a documentary flag. Each app must show the documentary photograph
visibly and accessibly, fetch and display its exact JPEG digest, retain its
credit, not label it as waiting for cleanup, not present routes/actions in it,
keep actual line work pending, leave the other verified topo visible, not
inherit it to the physical cliff, and render the old untyped photo with its
old behavior. All four witnesses and their report digest are required to
seal. The app-level proposal, list, offline/full-view fallback and guidebook
regressions execute with the exact installed SDK; a private real source
readback can be compared separately without publishing the original evidence
or claiming the controlled CI scene is a real owner receipt.
