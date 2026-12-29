# Signed guide panels

Use the resident preview and publication tools with a single packet and an empty staged array. This operation republishes a presentation in the climbing owner's immutable journal. It does not modify the RockDev document, render bytes, historical renderer numbers, original media, child records or human corrections.

## Read-only comparison

Send this packet to `rock preview` only. Replace placeholders with exact current public record references from the owner catalogue. The old TOPO belongs to the physical holder. The approved full-sheet TOPO belongs to its sector.

```json
{"packets":[{"original":"<authorized file sha256>","guide":"<exact guide>","sourceId":"<source uuid>","sectorId":"<sector uuid>","inspectTopo":{"id":"<holder uuid>","revision":1,"legacyId":"<old topo id>","sheetId":"<sector topo id>"}}],"staged":[]}
```

Read `projection.evidence`. The legacy image and background have exact asset IDs, revisions, lengths and SHA-256 values. Compare render.viewId, revisionId, expectedClimbIds, route starts, ink evidence, colours and renderer ordinals with publication and proof. Paths include full normalized coordinates, path digests, current revisions and printed labels. For each member use `rock photo CLIMB_UUID CLEAN_SHA256` and `rock photo CLIMB_UUID MARKED_SHA256` with that path's clean and marked references. Inspect the same rectangle on both images using the returned panel box [left, top, right, bottom] divided by imageSize [width, height]. The original can have a different resolution. A renderer without preparation evidence supplies diagnostics only. Its original crop and the full marked sheet are distinct assets.

The scoped service checks the existing reviewed catalogue panel receipt, duplicate render digest, sheet digest, sheet ordinal links, exact membership, dimensions and both immutable image byte hashes. A current source witness must bind the preparation document to the authorized file digest. Missing or ambiguous provenance, hidden records, held work, drafts, changes to the expected set and unverified or clipped paths block publication. Use a fresh inspection after a revision changes.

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
