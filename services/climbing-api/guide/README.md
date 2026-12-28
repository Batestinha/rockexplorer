# Guide verification and digitization

The owner runs step 6 with read-only evidence. The verifier has no authorization or write interface to the climbing database. Use the existing authenticated machine cohort for live checks. Keep inputs, outputs and the SQLite journal in the private operator directory.

## Inputs

Use a verified owner receipt, a matching bounded canonical readback and the member evidence for one sector. Verify the signed authorization, readback checksums, current owner revisions and source permissions in the trusted launcher before invoking the verifier. The CLI has no key material and cannot perform those transport checks. It is also suitable for replaying a sealed receipt offline.

Call `inspectGuide` from `probe.mjs` with the signed-in English machine viewer, origin, sector scope and an optional checkpoint writer. The scope contains sectorId, directions as exact text strings and photos keyed by parent ID. Each photo entry has sha and legend, an ordered array of printed label and name pairs. The probe checks image bytes and visible legend text at both sizes. Feed the result into the same authenticated run as the catalog, map, sheet, cluster expansion, and approach checks. A successful gallery check alone cannot certify map placement or navigation.

`verify.mjs` consumes one JSON object on standard input. Pass the private SQLite path as its argument. Use the fields in `verify.test.mjs` for the expected shape. A missing independent source inventory, unsupported position, uncertain media binding or incomplete member view is a finding. Do not populate expected climb IDs by copying the live records. Mapped approaches require matching parking and segment records and sector boundary, owner evidence and geometry checks in both views. Directions can stand alone.

The journal stores verification reports, feedback and tracing requests. Feed only authenticated current reports to Rockingest. Return source defects for investigation, retain projection defects with RockExplorer. Never accept a raw report as authority to modify a record. During private edition assembly, run `coverage.mjs` with the database path and a JSON object containing manifest, scope and ownerRevisions. Scope maps book IDs to expected sector IDs. The output is a candidate private manifest for the normal deployment signing path. Stale reports are excluded.

## Step 7

`trace.py` takes the journal path, task ID, original image and a JSON file of reviewed landmarks keyed by exact climb ID. Each binding supplies rgb, normalized anchors and a style of solid or dashed. The draft stays private. A missing original, unsupported stroke, wrong style or partial legend stops tracing. An updated image, revision or climb binding supersedes the older work. Keep the original with its guide ink visible until the owner has approved an independently checked replacement.

Validate locally with Node's test runner on `verify.test.mjs` with SQLite enabled and Python unittest on `test_trace.py` with NumPy and OpenCV installed.

For a single verified climb on a marked original, omit the fourth argument to try automatic tracing. The detector requires a unique series of regular, facing strokes or an isolated straight stroke. Each dash stays separate. Multiple candidates and unsupported markings remain pending for review. The detector cannot approve a replacement.

Keep a verified restriction separate from missing information. Send the withheld reason to the member probe in `scope.withheld`. The verifier checks the reason on both screens and rejects a conflicting mapped approach. No guidance is inferred from missing OSM data.

Run `trace.py JOURNAL --batch ASSETS [LIMIT]` over an authorized read-only directory of originals named by SHA-256. A batch handles eight requests by default. Jobs requiring more evidence keep their pending status and yield priority to untried photos.

Use the independent guide inventory to supply `expected.mapViews` and the corresponding probe scope. Count each displayed map once. Each entry carries its ordered PDF pages, owner map IDs, displayed SHA-256, numbered flag and any printed keys with their independently matched rock IDs and revisions. A joined view also needs its ordered original page hashes and join evidence digest. A figure and the backing full page may share an ID. The probe reads the displayed bytes at both viewport sizes. An edition with no map can supply a count of zero.

For a live placement check use inspectPlacement from placement.mjs on an
authenticated machine viewer. Supply sectorId, name, centre and the full list
of rocks with id and point (null if unknown). This uses the browser test map
helper and records only the scoped markers and camera checks. It opens Show
on map and compares the initial camera with closer zooms at both sizes.
A loaded marker can still be waiting for rendering. Count only stable views.
Keep unexpected points and missing markers separate. A zoom expansion is
diagnostic and cannot certify a cluster click or field accuracy.

### Chapter observations

Use chapter.sql under a bounded read-only transaction with psql variable
`area` set to the current parent area. Pass the JSON result unchanged to
the reader's chapter command. Recheck the export for drift before and after
probing. The protection flag conservatively includes correction data such as
generated presentation settings. It cannot identify a human author.

Call inspectChapter(page, base, scopes, save) with the signed-in English
machine viewer and the same sector scopes as inspectPlacement. Store the
result under chapter in the viewer report. Record a viewer failure under
fail. Run the following in a private working directory.

    node chapter-observation.mjs review.json member.json owners.json

Check the owner export, reader review and member report digests as a set.
A match requires the same rendered asset, unique drawn number, owner binding
and visible legend on both screens. Redrawn numbering may differ from print.
The output cannot certify line geometry, a guide map join or a location.
A timeout or a missing marker in the sampled cameras leaves the item open.
This probe uses the stacked boulder layout. Other layouts need their own checks.

## Original marked photographs and written access

The private chapter operator in `ops/climbing` accepts one independently
reviewed, single-panel boulder, new named problems and optional written walks.
It leaves the printed map reference in the description. Neither an inset nor
a page coordinate creates a geographic point. Existing records, retained
aliases, logbook links, reviews, non-legacy claims and uncertain identities
require a different review. The only supported archived predecessors are
the exact automatic retirement with withdrawn claims and empty presentation.

Supply sealed chapter plan, review, decisions, owners, approved asset receipt
and a private selection in the packet directory. Check all source bytes,
printed numbers, access limitations, current owner revisions and packet
membership before granting. Run `chapter-index.py` with that directory as
its argument and `guide-chapter.mjs` installed as `ops/chapter.mjs` alongside
the directory. Use that same operator at `/workspace/ops/chapter.mjs` in the
pinned owner runtime. The resulting review line binds the mutation, manifest,
records and actual operator bytes. The exact Platform CREATE grant must also
bind both counts. Validate, verify the grant, rehearse and require the exact
rehearsal digest for publication. Revoke and check denial. A second attempt
on a committed request must use readback. The operator never updates a record.

Use `inspectPrinted` from `check-printed.mjs` in the authenticated viewer to
wait for independent detail requests in sector and boulder views. Pass rock,
sector, sectorName, title, zero-based slot, sha256, size and legend triples
(number, name, grade). The companion `verifyPrinted` checks signed owner
readback, both views and walks opened through the sector on both screen
sizes. Keep the report separate from redrawn ink and geographic checks.
