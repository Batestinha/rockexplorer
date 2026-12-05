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

## From an accepted run to private reader images

Download `qualified-reader-<run>-<attempt>` from the exact successful Actions run. Preserve its artifact digest and the internal `receipt.json` SHA-256. The receipt binds the checked-out commits and trees, exact shared package SHA-256 and SRI, public build inputs, accepted browser report and six archive digests. Both built web trees must match before and after the browser tests.

Install the exact reviewed `scripts/reader-release/` directory on the host. Create a disk-backed mode-0700 work directory and hold the appropriate board lane while receiving the archive or materializing source files. Transfer the reviewed ZIP directly to `ingress.py receive` over standard input with your normal authenticated host transport. It checks the current pressure guard, exact byte cap and ZIP digest before publishing the local copy. The initial transfer is one compressed archive.

```bash
intake=/absolute/accepted/rockexplorer/scripts/reader-release/ingress.py
# Run receive on the build host with the reviewed hosted ZIP on standard input.
python3 -B "$intake" receive --output "$work/accepted.zip" --sha256 "$zip_sha" --bytes "$zip_bytes"
python3 -B "$intake" unpack --archive "$work/accepted.zip" --output "$work/artifacts" \
  --receipt-sha256 "$receipt_sha" --run "$actions_run" --attempt "$actions_attempt"
install -d -o root -g root -m 0700 "$work/sources"
for app in rockdb rockdev; do
  python3 -B "$intake" checkout --sources-root "$work/sources" --receipt "$work/artifacts/receipt.json" \
    --receipt-sha256 "$receipt_sha" --app "$app" || exit
done
python3 -B "$intake" inputs --artifacts "$work/artifacts" --sources-root "$work/sources" \
  --receipt-sha256 "$receipt_sha" --bases "$reviewed_six_bases" --approve-bases "$reviewed_bases_sha" \
  --api-inventory "$reviewed_api_path_inventory" --approve-inventory "$reviewed_inventory_sha" --output "$work/build-inputs.json"
```

Source fetches are exact shallow checkouts from the public canonical repositories and take one application at a time. The tool verifies origin, commit, tree and a clean checkout before publishing each directory. It sets wall-time and per-file caps and prints the process ID for each guarded Git step. The signed authority reuses the already verified retained trees for unchanged apps. A claimed build invocation holds only one role's stock Docker storage guard. Its exact process and unique tag are recorded in `<role>.build-launch.json`; reconcile the registry and returned build metadata after a guard stop.

The build plan input is a private JSON file with these keys.

- `artifacts` is the canonical absolute path holding the extracted Actions artifact.
- `receiptSha256`, `runId`, `attempt`, `workflowCommit` and `packageSha256` come from the independently accepted run and released package. Use JSON strings for the run ID and attempt.
- `commits` maps `rockexplorer`, `rockdb` and `rockdev` to the exact approved commits. `repos` maps `rockdb` and `rockdev` to separate canonical checkouts at those commits.
- `bases` and `outputRepositories` map the exact same six roles to the reviewed digest from the active signed set and to a distinct existing repository on `169.254.74.1:5055/topomare/`, respectively. The roles are `rockdb-api`, `rockdb-web`, `rockdb-operator`, `rockdev-drawpile-revision`, `rockdev-api` and `rockdev-web`. The output values are repository names without tags.
- `rockdbApiInventory` carries a basename-scoped file roster from the pinned live Catalog API as its `path`, `sha256` and signed `baseImage`. The loader accepts inert package source and fixtures from the existing runtime and requires the hosted archive to cover all populated runtime paths in the reviewed scope. The prior guidebook files are outside the candidate's dedicated print-map root.

Claim the strongsidecar release lane through the board and use a disk-backed private stage. The operator checks fresh pressure and starvation receipts while staging and before each guarded role build. Prepare can also run on a workstation with `--offline` if the private stage, reviewed checkouts and their canonical absolute paths will be identical on the build host.

```bash
operator=/absolute/accepted/rockexplorer/scripts/reader-release/deploy.py
python3 "$operator" prepare --inputs "$build_inputs" --output "$private_stage"
sha256sum "$private_stage/build-plan.json"
# Use the independently reviewed digest.
for role in rockdb-api rockdb-web rockdb-operator rockdev-drawpile-revision rockdev-api rockdev-web; do
  python3 "$operator" build --plan "$private_stage" --approve "$reviewed_build_sha" --role "$role" || exit
done
```

The operator uses the shared `topomare-guarded` builder and checks the exact base and new tag over the host registry's installed TLS authority. The linked Catalog API build reuses base layer descriptors in its original registry repository and performs no inherited-base `RUN` step. Its guidebook assets are isolated by the app's existing root setting. The host does no npm, TypeScript or Vite build. Candidate imports run in the actual reused base runtimes without network. Preserve each role's returned metadata. Under the same admitted lane, make the returned six `output-repository@containerimage.digest` images available locally by exact digest. `stage` checks those immutable local images and their app, package, artifact and base labels.

## Cold retained layers

After Catalog API and Catalog operator have completed, an independently reviewed amendment can link the accepted bytes for both web roles, RockDev API and Drawpile. Use a new private directory. Preserve the original build plan, metadata and any original attempt logs. The completed-role receipt maps exactly `rockdb-api` and `rockdb-operator` to `metadataSha256` and `digest` values. The latter includes `sha256:`. The base roster is a bounded read of the accepted RockDev API and revision worker images, grouped by role and app-relative directory. For an interrupted Drawpile build, pass the approved SHA-256 of its existing `build-launch.json`; an authenticated registry HEAD must confirm the tag is absent. A published digest stops the amendment for reconciliation.

```bash
python3 "$operator" amend-linked --plan "$private_stage" --approve "$reviewed_build_sha" \
  --inputs "$private_layout" --approve-inputs "$reviewed_layout_sha" --output "$linked_directory" \
  --completed-receipt "$completed_receipt" --approve-completed "$completed_receipt_sha" \
  --rockdev-inventory "$rockdev_roster" --approve-inventory "$rockdev_roster_sha" \
  --native-manifest "$active_drawpile_manifest" --approve-native "$active_drawpile_manifest_sha" \
  --approve-interrupted "$completed_interrupt_receipt_sha"
sha256sum "$linked_directory/build-plan.json"
# Each invocation acquires and releases the shared build admission lock.
python3 "$operator" build --plan "$linked_directory" --approve "$reviewed_linked_sha" --role rockdb-web
```

Omit `--approve-interrupted` when the original Drawpile role has never launched. Final stage keeps the original build plan and adds `--amended-plan "$linked_directory" --approve-amended "$reviewed_linked_sha"`. The six published role digests feed the same signed-release handoff.

Linked frontends serve the complete accepted application under a fresh nginx document root. Their URLs stay fixed. RockDev retains the separate map-volume routes and provider include with the supplied MIME, range and isolation settings. Linked stage reads back the new configs and selected static entry points from each actual image. The hosted browser checks exercise the same sealed web trees. Linked RockDev API retains its lock-selected nested map decoder and rechecks the stock API boot path. The revision image preserves the exact native manifest and two native tools while copying the identical executable verifier and protocol. Stage recomputes all these native digests.


## Registry-only recovery from a cold base

A linked BuildKit target can still cause the exporter to fetch retained compressed parent layers. If the exact guarded attempt stops, retain its launch logs and reconcile the candidate tag without repeating the solve. The registry-only preparation operates after the reviewed linked plan and the completed Catalog API and operator images. It also requires the reviewed original Catalog web interrupted-launch receipt. It does not change the prior plans or their metadata.

```bash
rebase=/absolute/accepted/rockexplorer/scripts/reader-release/rebase_readers.py
python3 -B "$rebase" prepare --linked "$linked_directory" --approve-linked "$reviewed_linked_sha" \
  --output "$rebase_directory" --approve-interrupted-web "$reviewed_web_interrupt_sha"
# Independently review the new build-plan.json and each role scratch-plan.json.
python3 -B "$rebase" run --plan "$rebase_directory" --approve "$reviewed_rebase_sha" \
  --role rockdb-web --approve-scratch "$reviewed_catalog_web_scratch_sha"
```

The same command takes each of the four role names and its own scratch-plan digest. Each call holds the installed stock storage lock and allocation lease around both the BuildKit image creation and the registry composition. The exact scratch tag and context path are emitted by preparation for the external exact-buildx-PID pressure watcher. The composition also checks kernel and protected pressure directly before publication and during bounded layer verification. The scratch image is a single regular-file layer using the shared `topomare-guarded` builder, with no parent image or build-time application command. Scratch tags are content-addressed to the approved runtime file manifest and their labels. Reuse requires re-reading the same image and validating all its files. A conflicting final tag is an explicit refusal.

The registry tool opens only the retained manifest, selected platform manifest and configuration, plus HEAD receipts for every retained base layer. It never GETs a retained base layer. It fetches only the new compressed scratch layer, verifies its compressed length/digest, the uncompressed tar digest and every selected regular file's path, owner, mode, length and hash. It appends the verified descriptor and diff ID to the ordered original history and produces new manifest and configuration metadata using the same image media format and platform. The entire base runtime configuration is carried forward with the new admitted role labels. Existing recognized base build attestations remain attached to their original index. The composed image receives its own signed-release evidence and does not claim inherited attestations as its own. A multi-platform index, unknown provenance, unrelated layer, missing base descriptor or existing conflicting tag blocks the process.

Final stage uses the original build plan and `--amended-plan "$rebase_directory" --approve-amended "$reviewed_rebase_sha"`. The four final role metadata files reference the independently verified composed images, while the completed Catalog API and operator remain from their original approved build. Their ordinary unprivileged runtime checks and the signed activation gate remain required. Keep completed manifests, scratch proof and interrupted attempts with the release receipt. The temporary per-role scratch filesystem is removed after the guarded packaging operation.


## Admit the candidate to the normal signed release set

The private layout JSON includes `activeReleaseSha256` and `projects`. The projects map has `rockdb` and `rockdev` entries. Each provides the exact current Compose project `directory`, its ordered Compose `files`, the hash `releaseEnvironmentSha256` of the active set's `environments/<app>.env`, and the separate `runtimeSha256` of `/etc/topomare/<app>/runtime.env`. Refresh the metadata and approval if another signed release becomes active. In particular, rebase on any later WABP release that completes before the readers.

Stage renders the current Compose files with `runtime.env` first and the signed image inventory second. It compares the complete rendered models, including inactive profiles. A mode-0600 combined environment is used only while the normal app release validators run and removed afterward. The live runtime and immutable signed environment files stay in place. The candidate Drawpile manifest and replay protocol hashes must equal the approved existing runtime values. Mismatches write a candidate image proof and halt. The installed stock authority needs its own separately qualified signed-runtime transition before it can activate mismatched native pins.

```bash
python3 "$operator" stage --plan "$private_stage" --approve "$reviewed_build_sha" --inputs "$private_layout"
sha256sum "$private_stage/signed-handoff.json"

cohort=/absolute/accepted/rockexplorer/scripts/reader-release/signed-cohort.mjs
install -d -o root -g root -m 0700 "$private_signed_directory"
node "$cohort" plan --handoff "$private_stage/signed-handoff.json" --approve "$reviewed_handoff_sha" \
  --tool-receipt "$reviewed_installed_tool_receipt" --approve-tools "$reviewed_tool_receipt_sha" \
  --sources-root "$reviewed_clean_sources_root" --directory "$private_signed_directory" --id "$release_id"
sha256sum "$private_signed_directory/reader-cutover.json"
```

The tool receipt supplies `toolSha256` for the installed Platform CLI, release manager, builder and contract. The planner verifies the current signature, uses the installed per-app planner for each reader, and assembles one unsigned release with exactly those two app entries changed. All other app entries stay byte-equivalent at the JSON contract level. The release owns Rockexplorer geography and Rockingest's coordinated inventory. It leaves the separate climbing owner and Rockingest direct engine releases to their existing deployment paths. An unchanged WABP keeps its signed application and lifecycle artifacts through the stock reuse path.

```bash
reader_plan="$private_signed_directory/reader-cutover.json"
node "$cohort" stage --plan "$reader_plan" --approve "$reviewed_signed_plan_sha"
node "$cohort" activate --plan "$reader_plan" --approve "$reviewed_signed_plan_sha"
# For a separately authorized rollback while that exact signed candidate is still enabled:
node "$cohort" rollback --plan "$reader_plan" --approve "$reviewed_signed_plan_sha"
```

These wrappers invoke the installed CLI's normal `stage-release` / `activate-release --services rockdb,rockdev`. Stage signs the candidate, checks the reader and rollback digests, and stages the exact source trees. Activation switches the signed inventory, immutable environment and source links before reloading the two selected systemd applications. The stock guard runs workspace contract probes and restores the preceding signed set if they fail. An explicit rollback uses the prior authenticated release only while the candidate is still the active set. If another signed upgrade intervenes, plan fresh app-scoped rollback instead of restoring the obsolete full inventory.

RockDB's operator image supplies the source-bound dormant migration/reconciliation tooling. RockDev's active `drawing-revision-producer` and dormant heavy `drawpile-export-worker` share the verified export image. A normal core reload does not start the dormant operations. The independent Drawpile outbox retains its original image and configuration. Run the stock `verify-containers` command for both apps after cutover, and retain the guarded cutover receipt, exact running digests, and application and browser probes. Example health probes are RockDB API `3340/health/ready`, RockDB web `3341/health/live`, RockDev web `3330/`, RockDev API internal `3300/health/ready`, and Drawpile revision producer internal `3412/healthz`.

Keep marked delivery disabled until both compatible readers and the owner pass production acceptance. For rollback after marked data exists, stop new marked delivery and confirm the owner's compatibility projection for already published values before restoring an older public reader.

### Rules 9 reader releases (shared package 2.15 and later)

Use the six-role release operator, not an older five-role or marked-only
workflow. The immutable Actions receipt must pin the same package version and
digest for both applications. For 2.15 and later it must independently seal
both browser/report.json (marked placement) and
pending-source-browser/report.json (pending location and sector maps). Each
report has its own exact digest and length and four successful desktop/mobile
application cases, including separate positive and negative controls. A crossed,
duplicated or missing report, mismatched package pins or wrong source fails
closed. The genuine 2.14 marked-only receipt still qualifies through this
operator with its original separate browser report.

Keep the extracted receipt and both accepted report files at their reviewed
direct paths until activation is completed. Ingress, source checkout,
preparation, linked and registry-rebased packaging, signed handoff, release
planning and final stage/activation reopen these bytes and carry the common
browserQualification witness. The signed plan size remains bounded. A prior
unversioned build-plan or handoff cannot bypass the new check: reuse its
immutable artifact receipt with the new preparation, rather than editing old
evidence. Rollback to the earlier signed release remains possible using the
stock rollback path even if the candidate's browser artifacts are no longer
available. Neither this qualification nor the app release enables an owner
write capability.

### Fresh registry composition (no interrupted builds)

After completing the two stock Catalog roles and preparing the linked
amendment, a fresh run can compose the other four verified overlays directly
on the signed registry parents, without first attempting a linked Docker
build of a large runtime. Use the fresh mode only before any of those four
original or linked build intents, launches, or output metadata exist. It
requires authenticated registry HEAD of each exact base digest and an actual
404 for each unique candidate tag. An inaccessible role or preexisting goal
is a refusal, not a synthetic interruption. Offline preparation cannot
produce first-use authority.

    python3 rebase_readers.py prepare --fresh \
      --linked "$linked_directory" --approve-linked "$linked_sha" \
      --output "$fresh_rebase_directory"

Independently review the returned plan SHA and every role's scratch-plan SHA.
Use the existing guarded `run --plan … --approve … --role … --approve-scratch
…` operation for each role. The first-use witness is part of the immutable
plan; the parent signature path, immutable base references, absence of older
original/linked launch files and both independent browser reports are
rechecked on consumption. The stock scratch payload and decompressed layer
verifier, exact parent descriptor composition and role labels are unchanged.
The existing interrupted-build mode still requires its actual interrupted
launch receipts and is separate. Use the normal six-role signed staging and
activation path, never make up an interruption or relabel an older artifact.
