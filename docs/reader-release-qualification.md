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

Download `qualified-reader-<run>-<attempt>` from the exact successful Actions run. Preserve the Actions artifact digest and the internal `receipt.json` SHA-256. The receipt binds the checked-out commits and trees, exact shared package SHA-256 and SRI, public build inputs, accepted browser report and the five archive digests. Both built web trees must match before and after the browser tests.

The build plan input is a private JSON file with these keys.

- `artifacts` is the canonical absolute path holding the extracted Actions artifact.
- `receiptSha256`, `runId`, `attempt`, `workflowCommit` and `packageSha256` come from the independently accepted run and released package. Use JSON strings for the run ID and attempt.
- `commits` maps `rockexplorer`, `rockdb` and `rockdev` to the exact approved commits. `repos` maps `rockdb` and `rockdev` to separate canonical checkouts at those commits.
- `bases` and `outputRepositories` map the exact same five roles to the reviewed running registry digest and to a distinct new repository on `169.254.74.1:5055/topomare/`, respectively. The roles are `rockdb-api`, `rockdb-web`, `rockdev-drawpile-revision`, `rockdev-api` and `rockdev-web`. The output values are repository names without tags.

Claim the strongsidecar release lane through the board and use a disk-backed private stage. The operator checks fresh pressure and starvation receipts while staging and before each guarded role build. Prepare can also run on a workstation with `--offline` if the private stage, reviewed checkouts and their canonical absolute paths will be identical on the build host. Build and activation cannot use that flag.

```bash
operator=/absolute/accepted/rockexplorer/scripts/reader-release/deploy.py
python3 "$operator" prepare --inputs "$build_inputs" --output "$private_stage"
sha256sum "$private_stage/build-plan.json"
# After independent review, use the reviewed digest below.
for role in rockdb-api rockdb-web rockdev-drawpile-revision rockdev-api rockdev-web; do
  python3 "$operator" build --plan "$private_stage" --approve "$reviewed_build_sha" --role "$role" || break
done
```

The operator only uses the shared `topomare-guarded` builder, writes a bounded role overlay and rejects an existing candidate tag. The host does no npm, TypeScript or Vite build. Candidate imports run in the actual reused base runtimes without network. Preserve each role's returned metadata. Under the same admitted lane, make the returned five `output-repository@containerimage.digest` images available locally by exact digest. `stage` checks those immutable local images and their app, package, artifact and base labels.

## Stage, activate and roll back

A separate private layout JSON supplies `rockdb` and `rockdev` entries. Each names its exact current Compose project `directory`, its ordered `files` as recorded by the live Compose project, the canonical `environment` file for the active signed release set, and the independently read `environmentSha256`. Keep release credentials and this stage private. The operator does not print resolved Compose models. It renders and compares both complete models, including inactive profiles, and changes only the five image slots and the Drawpile export/revision image's two coupled integrity digests.

```bash
python3 "$operator" stage --plan "$private_stage" --approve "$reviewed_build_sha" --inputs "$private_layout"
sha256sum "$private_stage/activation/plan.json"
# After independent review and coordinating the release-set handoff:
python3 "$operator" activate --plan "$private_stage" --approve "$reviewed_activation_sha"
# For a separately authorized rollback of this exact set:
python3 "$operator" rollback --plan "$private_stage" --approve "$reviewed_activation_sha"
```

Stage runs the normal app release validators and one resource-capped networkless Drawpile check against the candidate image. Activation requires all five reviewed old roles present and healthy, then takes a single-use attempt marker. It changes roles one at a time with no dependency starts, verifies the exact digest and readiness after each role, and runs both normal live validators. Each completed role has a separate durable receipt, followed by `applied-activate.json` only after both apps pass. A pressure guard closure or failed check stops the operation at that boundary. Inspect live digests and partial receipts before rollback or any further attempt. Rollback uses the paired prior image and integrity values, including when a candidate role is present but unhealthy. An absent service, changed Compose file, unexpected digest or outbox drift requires reconciliation by the release owner. Keep the prior images and release files until the active app release set is accepted.

RockDev's active `drawing-revision-producer` and its dormant heavy `drawpile-export-worker` share the verified export image. The operator does not start the dormant worker. It verifies the old `drawpile-outbox-worker` is unchanged. The application health checks include RockDB API `3340/health/ready`, RockDB web `3341/health/live`, RockDev web `3330/`, RockDev API's internal `3300/health/ready` and Drawpile revision producer's internal `3412/healthz`.

Keep marked delivery disabled until both compatible readers and the owner pass production acceptance. For rollback after marked data exists, stop new marked delivery and confirm the owner's compatibility projection for already published values before restoring an older public reader. The deployment owner records the accepted role digests in the existing signed release-set procedure and retains both environment files and probes while rollback remains available.
