# Marked cliff illustrations

Use the authenticated resident tools and current /library/guide-index.mjs and /library/guide-revision.mjs. A guide plate shows the original ink. It adds no geometry, tracing, protection, position or processing completion.

## Create an unnamed route

Use rock create with atlas-listings-v2. Set both draft.climbs[i].name and contribution.fields.name to the empty string. Supply kind ROUTE, label and matching printedLabel, rock referencing a CLIFF under the same sector, parentId equal to that UUID and climb ownership ROCK with matching rockId and ancestry. Include the current places and their before revisions or the complete new typed cliff in the same create. Preserve the source key, evidence, raw observations and normal grade contract. The label is the exact reviewed mark, up to 24 characters. No invented name is needed. A sector-only unnamed route is rejected.

## Add a reviewed set

Read the current sector, cliff and routes with rock record. Use only a public active CLIFF and its current ROUTE children carrying the packet guide and sourceId. Resolve missing printed labels or placements separately through the hierarchy protocol. A missing, stale, held, unverified or mismatched binding fails the packet.

1. Keep the original in the source library and preserve the marked crop and its evidence. Use rock stage with {"source":"<original SHA256>","images":["<base64 PNG>"]}. Retain the run UUID and assets keyed by PNG SHA256. The catalogue encodes a high-quality JPEG, verifies its bytes and issues an asset receipt. Explorer requests this exact JPEG without tone adjustment or overlay. Keep the actual PDF sheet number in page and document printed pagination separately in the assessment.
2. Use rock preview with {"packets":[packet],"staged":[run]} for one original and one cliff. Use the existing rockingest.guide-revision.v1 AMEND, subject geography, decision enrich throughout. Refresh importer from the SHA256 of /library/guide-revision.mjs. Use fresh request and scope UUIDs. Include sectorId, comparison, job and ordered actions in plan. Each action is {recordId,revision,decision,finding} with the current before revision. Each corresponding edit is {field,value,assessment,finding}. Use SHA256 of canonical JSON [assessment,value] for finding and of plan for review. Keep each underlying assessment and its SHA256.
3. First target the cliff with field formation. Supply value {sectorRevision,panels,estimate:null,remove:[]}. Each panel is {hash,original,members}. Use the staged JPEG sha256 as hash and {page,crop,receipt,assetId,byteSize} as original. Use the PNG digest for crop and copy the remaining asset fields exactly. Each member is {id,revision,number} where number is the route's exact printedLabel string. The 1–32 panels and 1–64 members per panel are in reviewed display order. A route or mark occurs only once per panel. Repeat the same route UUID and revision wherever the mark continues onto adjacent panels.
4. Follow with exactly one action per distinct route, field markedPanel and value {parent,hashes}. Use the cliff UUID and the ordered subsequence of JPEG hashes containing that route. The entire packet must fit the 128-action limit. Existing views and explicit presentation order remain intact. This is additive and rejects already linked images, removal, citation substitution and coordinate changes.
5. Check projection.rows and the ordered cliffPlates preview before rock publish with the same body. Retain the receipt and verify current records, plate order, labels and images. A receipt lookup by delivery digest resolves uncertain outcomes before further action. Never replay a possibly committed packet. Use rock photo with the holder UUID and JPEG digest to retrieve exact public bytes.

## Documentary photographs on climbs and places

Use one authenticated PDF and one public SECTOR, BOULDER, CLIFF, PROBLEM, ROUTE or PITCH in its sector. The photograph belongs to that record only. Use its active file contribution's sourceId, guide and subjectId. A caption cannot attach a route legend. Use the marked panel procedure above for actual marked illustrations.

Follow the guide-revision AMEND envelope and digest rules above with plan.subject = "documentaryPhoto", one action at the current record revision and exactly one edit. Use a fresh assessment digest, request and scope. Use the current sectorRevision even when targeting the sector itself. For an existing unchanged signed sourcePhoto, use decision "correct", field "classifyPhoto" and this value shape. Substitute exact current fields and the assessed caption. No stage or re-upload is needed.

```json
{"role":"DOCUMENTARY","subjectId":"<file subject UUID>","sectorRevision":12,"hash":"<JPEG SHA256>","page":8,"assetId":"<catalogue UUID>","byteSize":12345,"caption":"<caption and credit>","mediaRevision":1}
```

For a new image stage as above. Use decision "enrich", field "sourcePhoto" and this value shape.

```json
{"role":"DOCUMENTARY","subjectId":"<file subject UUID>","sectorRevision":12,"hash":"<JPEG SHA256>","page":8,"assetId":"<catalogue UUID>","byteSize":12345,"caption":"<caption and credit>","crop":"<PNG SHA256>","receipt":"<stage receipt SHA256>"}
```

For reuse on a climb, keep the exact PDF digest used by the signed import. Several chapters can share a guide title. Keep the active file citation's guide and subjectId even when the chapter filename differs or the subjectId differs from the climb UUID. A whole volume and a chapter are distinct originals.

When the title does not select one authorized file or a legacy catalogue omits the display flag, classification requires one broker-authorized PDF, one matching catalogue entry for that digest and one current sealed climb delivery. Its original, source, fields and evidence must match the active claim and the subject must still appear once on the climb. An explicit denial or hold blocks reuse. If the seal, claim or subject differs, inspect the current record and original delivery. Changing the guide, substituting a sibling PDF or staging another copy cannot establish that history.

Use rock preview with {"packets":[packet],"staged":[]} for reuse or include the stage run UUID for a new image. Check projection.rows[].documentaryPhoto, then rock publish with the identical body only after review. Check the typed documentaryPhoto in the preview and publication receipt. The owner stores the signed bindings at state.documentaryPhotos alongside the unchanged V2 record layout. Use rock record to check the asset identity, caption and media revision. Read the citation from Explorer view.media or the short list details.documentaryPhotos, matched by id and sha256. Raw record.media alone does not assert a role. The original guide-photo ID, catalogue ID and JPEG remain intact. The media revision increments on reuse. The caption includes the guide and PDF sheet. The documentaryPhoto citation binds the source and subject, request UUID, assessment digest and original JPEG. Its sourceDocumentId is a UUIDv8 from the first 32 hex digits of SHA256 of UTF-8 "rockingest:pdf:" followed by the lowercase original PDF digest, replacing hex positions 13 and 17 (one-based) with 8 and a. The signed mutation retains the full digest and the original import retains the stage proof.

Missing unique signed photo history means the last 512 revisions cannot prove an uninterrupted import with its preceding revision. Do not restage or relabel linked, changed, hidden or protected images. Resolve an uncertain outcome by receipt lookup before any further decision.

## Marked originals for a direct guide listing

Use `climbPlate` for one public, sector-owned guide-index ROUTE or PROBLEM with no physical rock or drawing yet. This places a reviewed original on that climb alone. It leaves the rock, printed label, processing, drawing and trace decisions unchanged. A reader reference can open a whole page or section. Its presence and dimensions do not establish which marks belong to the climb.

1. Read the current climb and sector with `rock record`. Compare the authorized PDF with the selected viewer's `{"inspect":"detail"}` result. `detail.guideReferences` lists reader entry points separately from `media`. Only the resident decides whether an image is marked and identifies the exact climb.
2. Use `rock preview` with the following inspection. Supply the original PDF digest, current revision, file source UUID and a fresh inspection UUID.

```json
{"packets":[{"original":"<PDF SHA256>","inspect":[{"id":"<climb UUID>","revision":3,"plateSourceId":"<file sourceId>","inspectionId":"<new UUID>"}]}],"staged":[]}
```

3. Check `projection.status[0].plateSource` against the record. It contains the file subject, guide, source, sector, current context, retained CREATE listing evidence, media count, ownership and drawing count. A stale context requires fresh inspection. A missing signed inventory, protected history, archive, changed source, unknown transition or hold cannot be resolved by re-uploading. The inspection checks at most 128 revisions. Use the existing formation procedures for physical owners.
4. For a positive assessment, preserve the original ink, evidence and credit. Stage the reviewed PNG crops from that PDF with `rock stage` as above. Keep the source, crop hashes, run UUID and returned JPEG receipts. Supply just the reviewed crops. The listing's page is evidence of the original import. Set each panel's page independently to its actual PDF sheet.
5. Use one `rockingest.guide-revision.v1` AMEND with fresh request and scope, current importer digest and the inspection's original, guide and sourceId. Set plan.subject and edit.field to `climbPlate`. Use the inspected sectorId and one enrich action for the exact climb at its current revision. Use the assessment, finding, job, comparison and review digest procedure above. Copy context, subjectId and listing verbatim from the inspection into the edit value.

```json
{"context":{"revision":7,"area":{"id":"<area UUID>","revision":3},"region":{"id":"<region UUID>","revision":1}},"subjectId":"<file subject UUID>","listing":{"manifest":"<digest>","beforeEvidence":"<digest>","page":"<retained page key>"},"panels":[{"page":5,"crop":"<PNG SHA256>","hash":"<JPEG SHA256>","assetId":"<staged asset UUID>","byteSize":12345,"receipt":"<stage receipt>","caption":"<reviewed attribution>"}]}
```

6. Preview `{"packets":[packet],"staged":[run]}` with 1–32 ordered additions. Review `projection.rows[0].climbPlate` for the decision, assessment, exact single-member media, source, ownership, rockId and drawingCount. Only after review use the identical body with `rock publish`. Look up any uncertain delivery before taking further action. Check the returned climbPlate receipt, next revision, unchanged ancestry and processing with `rock record` and JPEG digest with `rock photo UUID SHA256`.
7. Verify selected detail, enlargement, all ordered plates and the sibling control at both widths through both entries. Compare `detail.climbPlates.bindings` with the rendered media digests and `offline.item.climbPlates` from export inspection. A reference-only page stays separate. Only a later independent decision can establish the physical parent or digital line.

Release together with the owner and shared gallery. Apply `guide-climb-plate-authority.patch` to the current private authority, mirror `formation_index.py` and the merged importer, expose this protocol in the resident library and refresh the proof pins. Keep the signed formation inventory. Enable the signer last. On rollback disable new operations first and retain the compatible readers, committed history and assets.
