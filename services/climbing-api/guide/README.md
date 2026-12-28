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

## Reviewed chapter batches

The private batch operator in `ops/climbing` handles a mixed transaction.
It creates reviewed boulders and new problems and transfers matching sector
problems through a separate AMEND grant per sector. It needs at least one
new climb for the CREATE grant. An amendment-only review stays separate.
Run these commands with an isolated packet and the operator from this revision.

    python3 chapter_reconcile.py PACKET NETWORK_SHA256
    python3 chapter_batch.py preview PACKET chapter-owner.mjs PREVIEW
    python3 chapter_batch.py prepare PACKET chapter-owner.mjs READY

PACKET contains review, decisions, plan, owners, history, images and
policy JSON. Supply one sealed history array with all reviewed sectors.
Review the labels, membership,
map offsets, source details, variant parents, alternative starts and protected
records against the original. The policy seals the review, history, edition
source, network, retirement and ordered groups. Each group binds its sector,
key, ref, reviewed map, name, attribution, location hint, reason, legend triples
and corresponding descriptions. Supply fresh scope UUIDs, and the complete
sorted archivedAliases array of [record ID, alias] pairs. No alias moves.
A current alias, a human edit, a conflicting contribution or a logbook link
stops the transaction. Preserve the prior entries and resolve the discrepancy.

Use chapter-assets.mjs with the original PNG panels and an images.json mapping
from PNG digest to width and height pairs. Preview uses the pinned image encoder.
Stage only the approved panels with the asset owner and compare digests and sizes.
Keep the source markings and every problem on each panel. Use a fresh output
directory for each compilation. A partial batch or changed running catalogue
requires a new review. A full replay checks IDs and media and produces no writes.

Run chapter-owner.mjs offline with the preview and a private record snapshot.
Compare every resulting record with the primary source and the protected before
state. Only the exact CREATE grant and independently reviewed AMEND grants
together allow the live operator. Mount the approved packet at /packet with
read-only verifier sockets at /authority/create and /authority/<sector UUID>.
Set EXPECTED_MANIFEST and GUIDE_INDEX_ID, then GUIDE_ACTION to rehearse-machine.
Verify rollback, pressure, grants, current source packets, revisions and holds
again. Only publish-machine with GUIDE_REHEARSAL_SHA256 equal to the exact
rehearsal after digest may commit. Use lookup for ambiguous outcomes, repeat
the identical request and check for zero writes. Close and revoke all grants,
verify denial and retire temporary accounts. No public signers are required.

For map diagnostics run chapter_evidence.py with a directory containing
decisions, reconciliation and controls JSON. Bind controls to the decisions
digest. Each sheet identifies a sector, page rectangles in a common pixel
frame (left, top, width, height), excluded inset keys and controls (key,
source, individual or group basis, longitude/latitude point). Check spread
and held-out residuals. Two points alone provide no independent error estimate.
The report preserves unresolved starts and graded variants without assigning
new geometry. Existing written walks must retain their parking, sector,
distance, time, limitations and non-navigable state. Use the independent
route verifier for continuous paths on a current network.

Run batchScope and inspectBatch from check-batch.mjs in the authenticated
member cohort, then verifyBatch against the sealed inputs, full current
owner rows, repeated mutation receipt and written walk visits. Retry a whole
photo on both views and widths after a failed observation. A rendered active
sector outline is distinct from a sector pin and from any child marker.
Keep unplaced rocks, differing labels, missing panels and unresolved variants
open even when all observations of a selected batch pass.
