
### First citation and first original from a different PDF edition

For an existing public SECTOR, AREA or REGION without a citation to that edition, inspect the **target itself** with the read-only map inspection above. Use the actual authorized PDF digest, its unique registered guide label, the source UUID for that edition and a fresh inspection UUID. The owner checks the target revision. No other place supplies a citation, page, location or match.

When `requiresAssessment` is true, the result establishes document identity only. `EDITION_DELIVERY` requires a consistent active owner delivery. `TREE_NAMESPACE` requires no delivery history and a signed, still active placeTree creation for that exact source, document digest and guide. It uses the owner's content-addressed PDF UUID. An old arbitrary UUID or a matching title alone cannot establish this identity. If the result has a reason, resolve it before proceeding. Use the existing cited or provider PAGE procedure for those other bindings.

Only after independently assessing that this exact edition depicts the existing target, retain the assessment evidence and bind its SHA256 to the edit's `assessment`. Use the one-action AMEND `sourceMapSpread` example above, decision `correct`, with current target, sector and area revisions. Use a fresh group UUID and reviewed order. Include the following additional member inside the edit's value.

    "edition":{"basis":"<returned basis>","sourceDocumentId":"<returned UUID>","purpose":"HISTORICAL"}

Choose one of HISTORICAL, OVERVIEW or ACCESS_DRAWING. Purpose describes the source illustration and conveys no current access, navigation or safety statement. Keep the exact authorized original, guide and sourceId on the packet. Stage only that PDF's reviewed views with `rock stage`. Each view must use the inspected document UUID and the same new group. Include a full PAGE and any corresponding FIGURE with its own staged proof. Preserve distinct PDF and printed numbers. Omit documentPage, adjoin, replacePage and webMap. Include edition and all views in the finding and use the current mounted importer digest.

Check `projection.rows[0].edition` for the file citation, assessment, digest, document identity and purpose. Compare mapViews to the staged hashes, roles, pages and order. The owner rechecks under lock and adds the citation and map together in one revision. Missing proof, a changed head, a protected correction, withdrawn citation, suppression or explicit absence stops the operation. Only the resident decides on publication. Reconcile the original ticket and confirmed edition and mapViews before any further action. Verify fresh owner sources, prior maps, attribution, current geography and access, then check the online and refreshed saved guide. Later drawings from this cited edition use the ordinary new-group path with the same exact document. Never reuse the first-citation option for a second group.

### Exact chapter from a shared title or another map source

Use this variant for a registered, numbered PDF chapter when several files share the book title. The index and atlas may use different source UUIDs for that title. A title, page number or neighboring place alone cannot establish the document.

1. Check the original digest, authorization, edition title and file in `/library/documents.json`. Read the current target with `rock record`. For an established map, use the actual map source UUID and nominate a public owner with an original PAGE from that chapter. Its only role is to prove identity. No location, association or artwork is taken from it.
2. Use `rock preview` with one read-only inspection. Use the canonical title in `guide`, the exact registered label in `file` and a fresh inspection UUID. For a chapter cited by the target's own original index entry, use that target as `witnessId` and its file source as `mapSourceId`. For an existing atlas page, use its own source even if the target has another citation.

```json
{"packets":[{"original":"PDF_SHA256","inspect":[{"id":"TARGET_UUID","revision":7,"mapSourceId":"EXACT_SOURCE_UUID","guide":"REGISTERED_TITLE","inspectionId":"FRESH_UUID","chapter":{"file":"REGISTERED_FILE","witnessId":"PAGE_OWNER_OR_TARGET_UUID"}}]}]}
```

Check `projection.readOnly` and `projection.targets[0]`. A reason means no binding was issued. A successful `chapter` contains a signed receipt tied to this private preview. Inspect `chapter.binding` for the target and witness revisions, original, guide, file, chapter number, total, edition ID when recorded, exact source and document IDs, citation subject and `addCitation`.

* `ATLAS_PAGE` requires the active indexed chapter subject and a retained original page from a reviewed owner import. `INDEX_PAGE` uses an imported page in the index namespace. Compare `pages` to the witness's actual asset IDs, media IDs, sources and hashes.
* `INDEX_SUBJECT` verifies the target's exact original index contribution. If `pages` is empty, the document ID is the index registration for those bytes. It does not demonstrate a previous map. Keep an existing original's namespace. Inspect the actual page owner for that namespace.
* `existingViews` lists the target's matching full and cropped views, with a hash of each complete source. Compare against `rock record`. For a readback only, stop here.

For a separate new group, use the one-action `sourceMapSpread` AMEND with decision `correct` and current area and sector anchors. Keep the inspected title, source and digest. Copy the **entire** returned `chapter` to `value.chapter`. Supply only areaId, areaRevision, sectorRevision, a fresh mapId, chapter and views. Stage the reviewed originals from that PDF. Use the returned sourceId and sourceDocumentId on every view. Include at least one full PAGE and preserve distinct PDF and printed numbers. Supply your own assessment, order and any FIGURE or seam evidence. Include the whole value in the finding. Do not mix with edition, documentPage, adjoin, replacements, shared leaves or web media.

Compare the preview row's `chapter`, `citation` and `mapViews`. If addCitation is true, the new file credit and map commit together. Existing claims, other groups and geography remain unchanged. The issuer verifies the private inspection again, and the owner rechecks current records and history under lock. A hold, withdrawal, unresolved provenance, changed record or conflicting identity stops the operation. Only the resident decides whether to publish. Reconcile the original ticket before further action, then check the confirmed chapter, inspection delivery, citation, mapViews and fresh record. Check the original picker in both viewer entry points and a refreshed saved copy. Inspect again before a later addition.

For an unlinked AREA parking decision with a shared chapter title, inspect the current local AREA or direct SECTOR citation as both target and witness. Use only `INDEX_SUBJECT` with addCitation false. Keep the existing walkingNetwork AREA procedure and put the complete receipt in `value.witness.chapter` beside the same id and revision. Use one UNLINKED PARKING action, the same source, original and canonical title. Verify the arrival witness and unchanged link set. The map binding supplies no access, route, position or destination decision.
