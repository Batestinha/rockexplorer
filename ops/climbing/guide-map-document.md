
## First overview and exact document identity

Use the dedicated `sourceMapSpread` subject for a SECTOR, AREA or REGION. A related guide page can show a different formation. Opening it does not associate that page with a place.

Before adding a new map group, use `rock preview` with the following JSON. Replace placeholders with an authorized PDF digest, the current public record and revision, its exact file source and guide, and a fresh inspection UUID. Use the first cited record in target, area, anchor sector order. Send no staged assets or publication fields.

```json
{"packets":[{"original":"PDF_SHA256","inspect":[{"id":"WITNESS_UUID","revision":7,"mapSourceId":"SOURCE_UUID","guide":"EXACT_GUIDE","inspectionId":"FRESH_UUID"}]}]}
```

Check `projection.readOnly`, the identity, revision and original in `projection.targets[0]`. Copy its `sourceDocumentId` into every new view. DELIVERY uses a current owner delivery with one consistent digest and UUID. INDEX_PDF identifies the authenticated PDF in the resident's content-addressed UUID namespace when a legacy index has no delivery. It is a new document binding, not evidence of an earlier document registration. The signer checks the exact authorized bytes against one registered edition. An ambiguous edition, held source, conflicting document history or missing active claim stops a first attachment. Never fill a missing UUID with the source ID or a guessed value. For an existing group retain its mapId, document, source and order.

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
