
## First overview and exact document identity

Use the dedicated `sourceMapSpread` subject for a SECTOR, AREA or REGION. A related guide page can show a different formation. Opening it does not associate that page with a place.

Before adding a new map group, use `rock preview` with the following JSON. Replace placeholders with an authorized PDF digest, the current public record and revision, its exact file source and guide, and a fresh inspection UUID. Use the first cited record in target, area, anchor sector order. Send no staged assets or publication fields.

```json
{"packets":[{"original":"PDF_SHA256","inspect":[{"id":"WITNESS_UUID","revision":7,"mapSourceId":"SOURCE_UUID","guide":"EXACT_GUIDE","inspectionId":"FRESH_UUID"}]}]}
```

Check `projection.readOnly`, the identity, revision and original in `projection.targets[0]`. Copy its `sourceDocumentId` into every new view. DELIVERY uses a current owner delivery with one consistent digest and UUID. INDEX_PDF identifies the authenticated PDF in the resident's content-addressed UUID namespace when a legacy index has no delivery. It is a new document binding, not evidence of an earlier document registration. The signer checks the exact authorized bytes against one registered edition. An ambiguous edition, held source, conflicting document history or missing active claim stops a first attachment. Never fill a missing UUID with the source ID or a guessed value. For an existing group retain its mapId, document, source and order.

### Separate drawing from the same PDF on the same place

If a place has no matching file citation but already displays a CATALOG original, inspect **that target** with the request above. Use the existing PAGE's sourceId for mapSourceId and the exact registered chapter file label for guide when a book title is shared. The PDF digest is the authorized original. Never copy a nearby climb's source or use a web entry.

For basis `PROVIDER_PAGE`, check the returned sourceDocumentId and documentPages against the current owner. Select one entry and copy the entire object unchanged to **value.documentPage** in the AMEND below. It contains id, assetId, revision, hash and source, including the witness's own mapId, order, PDF index and optional printed page. This is a reference only. Use a fresh UUID for value.mapId and each new view's source.mapId. Keep the witness sourceId and sourceDocumentId, supply the distinct new page indices, printed labels and order, and stage only the new artwork. Omit adjoin, replacePage and webMap. Include documentPage in the finding hash.

The provider snapshot and current public PAGE must match exactly. An independent active owner delivery must bind the same source, PDF and document. A legacy approved delivery also requires the recorded source proof, receipt and a current non-retracted revision citing that document. Neither a withdrawn citation nor an attribution string supplies authority. If inspection returns a reason or the reference changed, review the current record and evidence before proceeding.

For an exact signed placeTree creation without a file kind, `TREE_PDF` uses the active creation claim with its original PDF hash and the same content-addressed document namespace as INDEX_PDF. Use the regular new group below without documentPage. A changed, ambiguous or missing creation claim cannot authorize this path.

Check preview mapViews against the new group, confirm the prior group on independent record readback, and verify both originals in the viewers and refreshed saved guide. A separate drawing has no effect on access, current conditions, routing or boundaries. Only the resident decides what to associate and when to publish.

Use `rock stage PDF_SHA256 page.png figure.png` for reviewed new files. Omit the figure when only the page is needed. Use one AMEND packet and the exact staged run. This example shows a single full page. All numbers are illustrative.

```json
{
  "packets": [{
    "contract":"rockingest.guide-revision.v1","operation":"AMEND",
    "request":"NEW_UUID","scope":"OTHER_NEW_UUID","importer":"IMPORTER_SHA256",
    "guide":"EXACT_GUIDE","sourceId":"SOURCE_UUID","original":"PDF_SHA256",
    "plan":{"job":"JOB_SHA256","comparison":"COMPARISON_SHA256","subject":"sourceMapSpread",
      "sectorId":"ANCHOR_SECTOR_UUID",
      "actions":[{"recordId":"TARGET_UUID","revision":7,"decision":"correct","finding":"FINDING_SHA256"}]},
    "review":"PLAN_SHA256",
    "edits":[{"field":"sourceMapSpread","assessment":"ASSESSMENT_SHA256","finding":"FINDING_SHA256",
      "value":{"areaId":"AREA_UUID","areaRevision":7,"sectorRevision":12,"mapId":"NEW_MAP_UUID",
        "views":[{"hash":"JPEG_SHA256","crop":"PNG_SHA256","receipt":"STAGED_RECEIPT_SHA256",
          "assetId":"ASSET_UUID","byteSize":12345,
          "source":{"sourceId":"SOURCE_UUID","sourceDocumentId":"INSPECTED_DOCUMENT_UUID",
            "mapId":"NEW_MAP_UUID","order":0,"role":"PAGE","page":4,"printedPage":18,"crop":null}}]}}]
  }],"staged":["STAGING_RUN_UUID"]
}
```

Hash the mounted /library/guide-revision.mjs for importer. Use SHA256 of compact recursively key-sorted UTF-8 JSON for finding over [assessment,value] and review over plan. Use current revisions of the target and both anchors. The sector must belong to the area and a region target must parent that area. Keep PDF page and optional printedPage distinct. A cropped FIGURE uses the same group, document, order and PDF page, its own staged fields, and a normalized source.crop of [x,y,width,height]. Follow the spread procedure above for joins.

Inspect `projection.rows[0].mapViews` from `rock preview`. Only the resident decides whether to use `rock publish` on that exact request. Check the original ticket, receipt, mapViews and fresh public detail before any further action. Reconcile uncertain outcomes without replay. The map association conveys no position, access permission or walking directions.

In Explorer open **Original guide map** and choose **Map view** to inspect figures and full pages. **Related guide pages** opens the separate book reference. The compact gallery keeps its default figure.

### Replace a legacy composite stored as a PAGE

Use this variant only after identifying a single public CATALOG page whose bytes represent a spread. The owner checks the exact provider snapshot and current source delivery. A standalone full page, a figure with a supplemental inset, and a web image have different contracts. Do not remove any of them to work around a rejected repair.

Use the AMEND envelope above with one `sourceMapSpread` action, decision `correct`, the current target revision and the current sector and area anchors. Use the original PDF digest for this chapter and the guide title on the owner's file citation. The locked owner independently matches the digest and source document UUID, including when several chapters share the title.

Supply a **fresh** mapId for the replacement assembly. Set `value.replacePage` to the current public media reference, copying the entire source object unchanged and using hash for its JPEG sha256. This is the only input that retires the old card. The old group ID is reserved by the provider. Using the fresh ID alone would create an additional card.

    "replacePage": {
      "id":"<old media ID>", "assetId":"<old catalog asset UUID>",
      "revision":3, "hash":"<old JPEG SHA256>",
      "source":{"sourceId":"<source UUID>", "sourceDocumentId":"<document UUID>",
        "mapId":"<old group ID>", "order":0, "role":"PAGE", "page":4, "crop":null}
    }

All example numbers are synthetic. For each missing full sheet and the joined figure, use the staged JPEG fields described above. Keep the same source ID, document and order. The new views all use the fresh group ID. A PAGE has its PDF index, optional printedPage and null crop. The FIGURE uses the first PDF index, null crop, the complete list of consecutive PDF indices in joinedPages and one reviewed join per seam. For example its source may contain these fields.

    "page":4, "role":"FIGURE", "crop":null, "joinedPages":[4,5],
    "joins":[{"pages":[4,5],"reason":"<reviewed reason>","evidence":"<observed continuity>"}]

If the exact originals are already separate public single-page groups on the same record, list those group IDs in `value.adjoin` and omit those sheets from staging. This retains their original assets and numbering. Never include the replaced group in adjoin. Check every retained page and all other groups before and after the operation. The owner does not discover or select siblings. A changed reference, unsupported provenance, active hold, human media correction or missing seam stops the operation.

Hash the **entire** value including replacePage and any adjoin in the finding. Compare `projection.rows[0].replacedPage` and `mapViews` from rock preview against the old reference and every intended original and figure. Only publish the identical reviewed input. Reconcile the original ticket and receipt first if interrupted. Read the fresh record, verify one current group and unchanged unrelated references, then check **Original guide map** and **Map view** in both apps and a refreshed saved guide. Each full page must open its own public image. The previous asset remains in provider history. Refresh the mapbook register after the identity change. No artwork or map position is generated by this operation.

A warm Explorer snapshot can retain the complete previous revision for up to 120 seconds after service updates. Compare the displayed revision to the receipt before assessing the card or downloading a new offline copy. If the owner and reader still disagree after refresh, retain the receipt and both revision numbers for inspection. Do not send the publication again.
