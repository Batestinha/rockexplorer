
## Keep an existing joined image or share a full leaf

Use one signed sourceMapSpread AMEND, decision `correct`, for one public owner. Pin the current target, sector and area revisions, exact authorized PDF, source ID, document ID, current provider snapshots and assessment. The provider references must match the source, place, role, group and bytes, with an independent active delivery for that exact document. A withdrawn place citation stays withdrawn. Use a fresh map UUID. Include the entire value in the finding. Do not mix these modes with web, documentPage or edition additions.

* For a misclassified single provider PAGE, supply `replacePage` as above. Add `retainAsFigure` containing the complete new **source object** of a joined FIGURE. Use the same sourceId, sourceDocumentId and order, the fresh mapId, role FIGURE, crop null, page equal to the first PDF sheet, joinedPages in consecutive PDF order, and joins with pages, reason and evidence for each seam. Include printedPage only if known. Stage only missing full PAGEs in views. Bare single PAGE groups can be moved via adjoin. The figure keeps its assetId, bytes and attribution. A new media reference supersedes the wrong role. No original file is replaced.
* For a PAGE with its own cropped FIGURE, supply `sharePages` as an array of exact PAGE references, each shaped like replacePage. Omit replacePage and retainAsFigure. Each selected pair stays intact and a guide-leaf reference to that same PAGE asset joins the new group. Use adjoin only for separate bare PAGE groups. Stage the reviewed joined FIGURE and any missing PAGEs in views. Use a common order for the assembly. The inset remains available in the original map viewer. No automatic pairing or deletion occurs.

Check preview mapViews including every assetId, hash and source, replacedPage where applicable, the projected record digest and any holds before deciding whether to publish. After publication compare the receipt and independent rock record, including the unchanged inset groups and guideMaps membership. Stop on any drift. A prior assembly cannot be submitted as a new correction with stale revisions. Recover the original ticket instead.

Use rock jobs validateViews first. For either app, open the detail with actions [{"guideMap":"open"}], inspect steps[].guideMap.views, and select by one-based index with {"guideMap":2}. Confirm digest and caption on each leaf. For an exact visible gallery image use {"media":"<64 lowercase hex>","control":"Enlarge"}. RockDev gallery and map controls require the redirect to servedBy rockdb. Standalone RockDev does not support them. Compare an updated offline save separately.

### Assemble explicitly selected mixed PAGE and FIGURE cards

Use this variant only when your review identifies the cropped figures as partial displays to retire. To keep independent insets, use sharePages instead. Start with a fresh `rock record` for the target, its AREA and the anchor SECTOR. Use one signed `sourceMapSpread` AMEND, decision `correct`, for the current target revision. Use the exact authorized PDF digest, guide, source UUID and mounted importer digest. Set areaId, areaRevision, sectorRevision, mapId, views and assembly in the edit value. Omit all other modes.

Each reference below is an object containing `id`, `assetId`, media `revision`, `hash` copied from the JPEG sha256 and the **entire unchanged source object** from that media entry. The strings inside angle brackets below stand for those objects or digests. List every leaf once in the joined figure's PDF order. Do not select unrelated cards.

**New assembly.** Choose a fresh mapId and the order. Stage only one reviewed joined FIGURE. Its source must use that mapId, order, original sourceId and sourceDocumentId, the first PDF page, null crop, joinedPages and evidence and reason for every join. Use the usual staged fields in views. Pair each full provider PAGE with its own cropped FIGURE.

```json
{"assembly":{"leaves":[
  {"page":"<PAGE reference A>","retireFigure":"<FIGURE reference A>"},
  {"page":"<PAGE reference B>","retireFigure":"<FIGURE reference B>"}
]}}
```

The owner creates new media references to the original page assets, preserving their hashes, folios and attribution. It suppresses the named old display references. The provider snapshots remain intact.

**Existing signed assembly.** Use its current mapId and `views: []`. Omit staging. Pin its FIGURE including all seam evidence. For each leaf, page names the **retained joined group's PAGE**, retireDisplay names the redundant full PAGE reference in the old mixed group and retireFigure names that old group's crop. Supply evidence as the SHA256 of your retained comparison of the two exact renders. The JPEG hashes can differ. The authenticated PDF, document UUID, source, sheet and printed folio must agree.

```json
{"assembly":{"reuseFigure":"<joined FIGURE reference>","leaves":[
  {"page":"<retained PAGE A>","retireDisplay":"<old PAGE A>","retireFigure":"<old FIGURE A>","evidence":"<comparison digest A>"},
  {"page":"<retained PAGE B>","retireDisplay":"<old PAGE B>","retireFigure":"<old FIGURE B>","evidence":"<comparison digest B>"}
]}}
```

Reuse requires one provable signed addition of the whole joined group, unchanged since publication. It keeps every destination asset and its order. It retains redundant renders in provider history. Missing delivery, inconsistent evidence, protected selections, pending decisions or unaccounted corrections stop the repair. Keep unresolved cards open.

Bind the entire value including assembly in the finding. Compare `projection.rows[0].assembly`, `mapViews` and `afterRecord` from `rock preview` to your selections. Only the resident decides on publication. Reconcile the original ticket and verified records' assembly and mapViews before further work. Check the fresh record, membership in guideMaps where present, all unrelated cards and every retained asset. Verify the figure, both original links and card order through both apps and a refreshed offline save at that revision. Recheck the mapbook links. Never replay an uncertain write.
