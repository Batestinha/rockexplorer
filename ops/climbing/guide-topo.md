# Signed guide panels

Use the resident preview and publication tools with a single packet and an empty staged array. This operation republishes a presentation in the climbing owner's immutable journal. It does not modify the RockDev document, render bytes, historical renderer numbers, original media, child records or human corrections.

## Read-only comparison

Send this packet to `rock preview` only. Replace placeholders with exact current public record references from the owner catalogue. The old TOPO belongs to the physical holder. The approved full-sheet TOPO belongs to its sector.

```json
{"packets":[{"original":"<authorized file sha256>","guide":"<exact guide>","sourceId":"<source uuid>","sectorId":"<sector uuid>","inspectTopo":{"id":"<holder uuid>","revision":1,"legacyId":"<old topo id>","sheetId":"<sector topo id>"}}],"staged":[]}
```

Read `projection.evidence`. The legacy image and background have exact asset IDs, revisions, lengths and SHA-256 values. Compare render.viewId, revisionId, expectedClimbIds, route starts, ink evidence, colours and renderer ordinals with publication and proof. Paths include full normalized coordinates, path digests, current revisions and printed labels. For each member use `rock photo CLIMB_UUID CLEAN_SHA256` and `rock photo CLIMB_UUID MARKED_SHA256` with that path's clean and marked references. Inspect the same rectangle on both images using the returned panel box [left, top, right, bottom] divided by imageSize [width, height]. The original can have a different resolution. A renderer without preparation evidence supplies diagnostics only. Its original crop and the full marked sheet are distinct assets.

The scoped service checks the existing reviewed catalogue panel receipt, duplicate render digest, sheet digest, sheet ordinal links, exact membership, dimensions and both immutable image byte hashes. A current source witness must bind the preparation document to the authorized file digest. Missing or ambiguous provenance, hidden records, held work, drafts, changes to the expected set and unverified or clipped paths block publication. Use a fresh inspection after a revision changes.

## Diagnosing a prepared sheet

For a fresh read-only comparison include a new canonical UUID as `inspectionId` **inside** `inspectTopo`. This form requires a non-null sector sheet ID. Use `rock preview` only. Keep the receipt for each inspection. A repeated request can return its earlier receipt.

```json
{"packets":[{"original":"<authorized file sha256>","guide":"<exact guide>","sourceId":"<source uuid>","sectorId":"<sector uuid>","inspectTopo":{"inspectionId":"<fresh uuid>","id":"<holder uuid>","revision":1,"legacyId":"<holder topo id>","sheetId":"<sector topo id>"}}],"staged":[]}
```

Check `projection.readOnly`, the echoed `inspectionId` and both results.

* `document` identifies the preparation's sourceDocumentId. Each member has climbId, revision, counts of matching-document omissions and conflictingOmissions, and current delivery head status. MATCH includes the verified delivery payload hash. ABSENT, OTHER_DOCUMENT, INCOMPLETE and CONFLICT distinguish unverifiable or inconsistent heads. No unrelated digest is returned.
* `document.status` is OMISSION_WITNESS for a matching live source claim or CURRENT_DELIVERIES when all members have matching current owner UPSERT deliveries in the absence of such claims. MISSING or CONFLICT blocks the binding. A completed contribution needs no invented omission.
* `crop` counts sheetPanels, renderLinks and verifiedAssets for this exact sector, sheet and legacy render. NO_SHEET_PANEL and NO_RENDER_LINK distinguish absent catalogue panels from panels without the duplicate render digest. ASSET_MISMATCH means no linked row passed the clean and marked asset, byte and dimension checks. AMBIGUOUS means multiple rows passed. MEMBERSHIP_MISMATCH means a row failed the exact climb and sheet ordinal check.

Only a verified document and a VERIFIED crop return `panel` and `evidence.basis` together. They are inputs to review. The signed amendment still rechecks the graph, permissions, bounds, geometry and labels. For a missing crop, independently inspect the direct frame option below. Never substitute a similar image, same-sheet candidate or legend match for a verified crop.

## Atomic correction

Use the normal rockingest.guide-revision.v1 envelope with fresh request and scope UUIDs, the same original, sourceId and guide, operation AMEND, and importer set to the SHA-256 of /library/guide-revision.mjs. Use one plan with subject topoRevision, sectorId, job and comparison digests, and one action with recordId equal to the physical holder, its before revision, decision correct and finding. Supply one edit with field topoPanel, assessment digest, finding and the following value.

```json
{"legacyId":"<old topo id>","sheetId":"<sector topo id>","basis":"<evidence.basis>","panel":"<replace with the entire projection.panel object>","lines":[{"climbId":"<uuid>","revision":1,"label":"<verified printedLabel>","pathSha256":"<path digest>"}]}
```

### Placing labels

Decide the label position separately for each line after viewing the marked photo and the tracing on its clean crop. Include `placement` on the corresponding entry in `lines` before hashing. The centre is expressed as fractions of the **panel** measured from its top left. For example, `"placement":{"x":0.76,"y":0.9,"point":0,"via":[{"x":0.72,"y":0.85}]}` connects that position through an optional bend to the first recorded vertex of this climb. Use a zero-based `point` index anywhere on the tracing. Omit both `point` and `via` for a bare badge. To convert a sheet point, subtract the panel origin in pixels and divide by the panel width and height.

Look for the section that distinguishes each route. Routes sharing a finish may be clearest at the starts, routes sharing a start at the exits, and variants at the branch. Keep badges entirely on the photo with breathing room, clear of holds, neighbouring numbers and any unrelated paths. Inspect the result on a phone and at full size. The viewer preserves your positions, path identities and order. Omission remains supported for existing publications and incomplete layouts. A placement changes only the presentation. Reinspect before publishing an updated presentation.

Include each member exactly once in the intended order. Use the existing verified printed label for each identity, including any human correction. A different record label needs its own protected record revision first. The resident assesses the exact source and supplies the decision. Hash compact UTF-8 JSON with recursively sorted keys, preserving array order. The finding is SHA-256 of [assessment,value]. The review is SHA-256 of the completed plan. Inspect the projected topoPanel and before and after hashes. Submit the same body to `rock publish` only after review. Use `rock receipt DELIVERY` on uncertain outcomes. Never resubmit blindly.

The owner checks the exact grant and current graph under the write lock, rehearses with rollback and binds the commit to that result. The resulting holder revision and journaled decision are atomic. Explorer uses the accepted sheet, exact paths, labels and order for the physical holder and its member details while those bindings are current. Digital topo always displays its overlay. Original displays the printed image in the same frame. A changed member revision invalidates the panel. The display lookup checks the most recent 128 holder revisions. Reinspect before renewing a stale presentation.

## Replacing small or repeated guide photographs

Use this operation when an approved sheet has a better photographic source. Inspect the PDF at native detail, including embedded images, and compare the actual boulder, perspective and route features. Decide which pictures belong together, which are distinct views, how the routes align and where the numbers belong. A direct upload stays independent. Never substitute a similar looking photograph for the one used to trace a line.

Prepare two matching PNGs for each view from the authorized PDF. Keep the printed photo for Original. On the other image remove printed ink and numbers, retain the rock detail, inspect at full size and trace on those exact pixels. Check the route identities and any shared starts or finishes against the marked guide. Stage the PNGs using rock stage with that PDF as source. The clean image is only a background for the digital lines. The marked image is only an alternate view in the same card.

Use one AMEND packet, plan subject geography, one correct action on the current BOULDER or CLIFF and one guideGallery edit. Cite the exact sourceId and guide (file title for records without a guide name). Use the staged run UUIDs in the top-level staged array. Each clean and original object contains crop (the PNG digest key) and the returned assetId, sha256, receipt, width, height and byteSize. Use the same assessment, finding and review hashes as above. The edit value has this shape.

```json
{"sectorRevision":1,"sheetId":"<approved topo id>","imageSha256":"<published render digest>","revisionId":"<published revision>","backgroundSha256":"<prepared sheet digest>","frames":[{"page":1,"verification":"<describe the visual check>","original":"<replace with staged object>","clean":"<replace with staged object>","lines":[{"climbId":"<uuid>","revision":1,"label":"<printed label>","points":[{"x":0.2,"y":0.8},{"x":0.4,"y":0.1}],"placement":{"x":0.2,"y":0.9,"point":0}}]}]}
```

Include all local climbs on that sheet. Each frame has its own ordered lines and unique printed labels. Coordinates are fractions of the entire new clean photograph from the top left. Inspect the projected guideGallery and the record hashes with rock preview. Publish that reviewed body once and check the receipt. Verify the holder and climb views including Original and enlargement. If the bindings change, the gallery falls back to the approved sheet. Review the new evidence before submitting a fresh decision.

### Different printed marks on the same exposure

Use one frame and one clean asset. The frame original is the default marked photograph. When another climb has a different marked version of the same view, include an optional `original` on its line. Use the same staged asset object as for the frame original, including the PNG crop hash, returned assetId, sha256, receipt, width, height and byteSize. Each line without an override belongs to the default original. At least one line must use the default. Several lines may share a marked asset. Keep the exact source crop for each distinct set of marks and review each one against its matching geometry. Document the source objects and associations in verification. Include every staged run in the same preview and publication. Inspect the returned guideGallery before publishing. The holder has one digital photo and a printed-line selector in Original. Each member opens the source version for that climb directly.

## When there is no verified sector crop

Use the read-only inspectTopo envelope above with `"sheetId":null` and the current physical holder revision. Supply the actual legacy publication ID as legacyId. The result has panel null. No sheet receipt is minted. This mode requires current source-linked catalogue tracings on the individual climbs, even if the sector has no publication. The owner checks the current UPSERT delivery for every member against the source, document UUID and authorized PDF digest. A completed climb needs no omission. For the existing sector-sheet operation, missing omission witnesses can likewise be resolved by current matching deliveries. A conflicting witness still blocks.

Use `rock photo HOLDER_UUID SHA256` for evidence.legacy and evidence.background. This reads a current public ROCKDEV photo or topo from RockDB's immutable Explorer copy. If the replica is missing, use a current CATALOG reference with the identical digest where available. Retrieve paths[].clean and paths[].marked with `rock photo CLIMB_UUID SHA256`. Compare the hashes before inspection. The render records starts, numbers, ink and membership. Each path contains its delivery hash, preparation, points, pathSha256 and sameBackground. Points are normalized on that path's clean image. A false sameBackground means those coordinates are on different bytes. Verify the registration visually before using any points on another exposure.

For one exposure, stage matching PNGs from the granted PDF and use **one guideGallery** as described above. This single signed AMEND accepts the panel and corrects its display atomically. Set the following value fields from the new inspection.

| Field | Value |
|---|---|
| sectorRevision | evidence.sectorRevision |
| sheetId | evidence.legacy.id on the holder |
| imageSha256 | evidence.legacy.sha256 |
| revisionId | evidence.render.revisionId |
| backgroundSha256 | evidence.background.sha256 |
| direct | object containing basis from evidence.basis and sourceBox |
| frames | one frame with the staged clean and original of equal dimensions |

Use sourceBox [left, top, right, bottom] as fractions of the entire PDF page from its top left. Use the one-based PDF sheet as page. Include each member once, in the chosen order, with the current printedLabel as label and its revision. Supply points on the **new clean frame** and document the crop, alignment, removal of old ink and path verification in verification. This mode uses one marked original for all members. The evidence basis pins the old paths independently of the signed new geometry. Crop interpretation and visual verification belong to the resident. Confirm the projected guideGallery and the holder revision before publication. Use rock receipt on uncertainty. Reinspect for a subsequent correction. Keep using the sector-sheet protocol for an existing accepted sheet and crop.

### Checking a selected exposure

The latest authenticated direct guideGallery amendment per holder and sheet selects the frame. Use a fresh inspection and current revisions to replace that choice. Previous amendments remain in history. A newer decision that fails validation does not reactivate an older decision. Different sheets and separately traced views remain independent. Explicit gallery ordering takes precedence.

On the owner detail, check details.guideLayers for direct, selection.holderId, sheetId and basis, and the ordered members with their signed pinned and current head revisions. Compare frames[0].clean and original and the lines against the reviewed decision. A legacy drawing can supply the source link even if it is ineligible as a public photograph. Its presence in the gallery is unnecessary. The reader needs both exact catalogue frame assets. An unavailable pair leaves other eligible views available.

Only an uninterrupted history of signed service description or location-hint changes may continue a direct member binding, with all other facts preserved. The check is bounded to 32 changes per member. Other drift requires fresh inspection. Refresh saved details and media for offline review. In the browser, compare Digital topo and Original on the holder and each linked climb. Use the focused picture's frame for visible bounds. The underlying image can extend beyond that frame for a cropped sheet.

## Marked segments at a shared stance

Use `segmentTopo` for explicitly reviewed annotations on existing public CATALOG route photographs from one authorized web capture. It can act on a deferred drawing without running the trace worker. It neither approves that drawing nor changes the climb, its printedLabel, ascent history or any photo. The signed decision covers only the declared routes on each exposure. Other members keep their ordinary legend.

### Inspect one exposure

Use `rock record` for current public records, `rock gallery SOURCE GALLERY ENTRY image` (or `original`) for the exact archived variant and `rock photo ROUTE_UUID SHA256` for the public copy. Compare bytes, orientation and dimensions. Each route must cite the same captured URL, guide and source through an active contribution and carry the exact marked asset. A separate table or photograph may be evidence without being drawn.

Send this shape to `rock preview` only. Use a fresh inspection UUID for each read.

```json
{"packets":[{"original":"<page JSON digest>","guide":"<guide>","sourceId":"<source UUID>","sectorId":"<sector UUID>","inspectTopo":{"id":"<cliff UUID>","revision":1,"inspectionId":"<fresh UUID>","segmentPhoto":{"gallery":1,"entry":2,"variant":"image"}}}],"staged":[]}
```

Check projection.target, photo and committed. Null means no signed segment head on this holder and exposure. A prior decision includes version, frame and sources. It records the last commit even if later drift prevents display. This read does not authorize an edit.

### Review and publish

Use one normal rockingest.guide-revision.v1 AMEND with fresh request and scope UUIDs, the current importer SHA-256, page digest as original, guide, sourceId and no staged assets. Plan subject and edit field are both `segmentTopo`. Supply job, comparison and sectorId. Use a single correct action on the current cliff UUID and revision. As above, finding is the canonical hash of [assessment,value] on both edit and action. Review is the canonical plan hash. Assessment identifies your visual review.

Structural notation for the edit value follows. Supply actual values for every variable.

```js
ref = {id,revision,subjectId}
source = {gallery,entry,variant,sha256}
reading = {source:source.sha256,mark,grade,uncertainty}
binding = {routeId,pitch:null}
segment = {id,side,optional,mark,uncertainty,bindings:[binding],readings:[reading],
           points:[{x,y},{x,y}],placement:{x,y,point:0}}
connection = {entry:entrySegmentId,exit:exitSegmentId,uncertainty}
frame = {previous,source:source.sha256,assetId,mediaRevision,size:[width,height],
         routes:[ref],stance:{id,x,y},segments:[segment],connections:[connection]}
value = {capture,sources:[source],sectorRevision,frames:[frame]}
```

* Set capture to the exact web URL. Copy the one-based gallery and entry and explicit variant from each indexed observation. Use 1–16 distinct digests. Supply 1–8 frames in the same transaction. Use the existing photo assetId and media revision, the displayed pixel dimensions and the inspected previous version UUID or null. Each frame supersedes only that exposure. Carry forward every segment to retain.
* Supply the routes being reviewed with each current revision and source subjectId. Membership alone implies no segment. Give the stance and each segment their own stable UUIDs. Repeat a literal mark whenever it is printed again. Use ENTRY into the stance or EXIT from it and a boolean optional. Draw ordered points in full-photo fractions from the top left. Include the stance coordinate as the exact last entry point or first exit point. Place the badge explicitly with the optional zero-based leader point and via bends described above.
* Bind each line explicitly. Use a routeId from routes and either null for pitch or the exact existing pitch ref with its own revision and source subjectId. The pitch must cite its route and appear in that route's pitchIds. No pitch row is required. Multiple bindings can identify shared ink. For an unresolved association use an empty bindings array and supply uncertainty. Uncertainty is text or null, independently for each segment, reading and connection.
* Readings preserve each cited source digest, verbatim mark and grade (each nullable), including disagreements. Use an empty array when there are none. Connections reference segment UUIDs on this frame. An empty array asserts no connections. Neither the stance, a matching mark nor a grade creates a connection. Use public-facing text only.

Review projection.rows[0].segmentTopo and segmentFrames against the photos and the separate witnesses. Check each segment UUID, literal badge, optionality, readings, uncertainty, bindings and connections. Resolve stale or protected references before a new decision. Publish the exact reviewed body once using the authenticated tool. On uncertainty consult `rock receipt DELIVERY`. Compare segmentVersion and segmentTopo in the verified result with the request and a fresh inspection for each exposure. Correct by a new signed amendment at current heads.

The shared viewer draws over the original pixels. Original hides the annotations. A size mismatch withholds the overlay. Compare details.segmentFrames with the rendered segmentVersion and segments from the exact media action. Use `{"media":"<photo digest>","segment":"<segment UUID>"}` to focus one row even when marks repeat. Check the selected pitch, compact guide, enlargement and each exposure in both versions. Save a fresh copy for disconnected verification. A stored decision, a visible mark and a successful browser action are separate observations.
