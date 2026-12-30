# Indexed web photographs

Use this AMEND for a marked photograph shared by a cliff and its routes, or for a photograph on one marked route under a cliff. One image per transaction. Only an explicitly identified standalone webPhoto can gain a shared legend. Existing providers, bytes, captions and mark identities remain intact.

1. Inspect the authorized capture and its asset-index.json. Use the SHA256 of the page JSON as SOURCE. Count both the gallery in galleries and the entry within that gallery from 1. Choose original for exact archived JPEG bytes, or image for the exact indexed JPEG rendition. A PNG original requires an explicit choice of image. No conversion or remote download occurs.
2. Run `rock gallery SOURCE GALLERY ENTRY original` (or use image) for read-only checks. Compare web, sha256 and byteSize with the reviewed entry. A service pin mismatch stops before staging. Report it for release verification.
3. Run `rock stage-web SOURCE GALLERY ENTRY original` with the reviewed variant. Keep the resolved stage response. Set asset to the entire assets[sha256] object including receipt and web. Keep run for staged. If queued, retrieve the same ticket using rock jobs. Check uncertain outcomes before resubmitting.
4. Use `rock record` for current sector, cliff and route revisions and the matching sources. Use the route source's guide, sourceId and exact subjectId. The subject can differ from the route ID. Each route must cite the exact capture URL through an active contribution and have a verified printedLabel. The cliff need not cite the same page. A different page, hold, pending edit, inactive route, changed parent or mismatching mark blocks the operation.

## Native revision

Use the usual `{"packets":[packet],"staged":[run]}` with the digest rules in /library/TOOLS.md. Use a fresh request and scope UUID and the SHA256 of /library/guide-revision.mjs as importer. The following is structural notation. Each identifier stands for its actual JSON value.

```js
packet = {contract:"rockingest.guide-revision.v1",request,scope,importer,original:SOURCE,
          guide,sourceId,operation:"AMEND",plan,review:hash(plan),edits}
plan = {job,subject:"webGallery",comparison,sectorId,actions}
member = {id:routeId,revision:routeRevision,number:printedLabel,subjectId}
firstValue = {asset,caption,sectorRevision,parent:{id:cliffId,revision:cliffRevision},members}
edit = {field,assessment,value,finding:hash([assessment,value])}
action = {recordId,revision,decision:"enrich",finding:edit.finding}
```

For a shared panel, start with the cliff action and a webPanel edit using firstValue. Provide 1–64 unique members in reviewed legend order. Follow with exactly one route action and webLink edit per member in that same order. Each link value is `{parent:cliffId,hash:asset.sha256,id:routeId}`. Use one field string per edit. Include every target exactly once, with its current revision. The same marked PHOTO and ordered problemIds appear on all targets without drawn paths.

For a standalone photograph use exactly one route action and a webPhoto edit using firstValue with a single member. Only that route gains a PHOTO, without a shared legend.

## Link a previously published standalone photograph

Use the same webPanel envelope and cliff action. Reuse the exact asset object, stage run and caption from the earlier webPhoto. Supply current sector, cliff and member revisions. For each member already carrying that standalone image, **replace its webLink edit** with the following edit and recompute its finding. Keep the corresponding enrich action. Use webLink only for members without the image.

```js
value = {parent:cliffId,hash:asset.sha256,id:routeId,
         request:priorWebPhotoRequestUUID,mediaRevision:currentPhoto.revision}
edit = {field:"webBind",assessment,value,finding:hash([assessment,value])}
```

The inner request is the earlier signed packet's request UUID. The outer packet needs its own fresh request and scope. A ticket, delivery hash or stage run cannot identify the prior mutation. For a single existing route the two fields in order are webPanel and webBind. Include only independently verified members, even when printed and digital numbers coincide.

The owner checks the committed service decision, page, index, gallery, entry, variant, image digests, source subject, parent, printed label, caption and stage receipt. The local media and correction history must be continuous and unchanged since publication. A conflicting, suppressed, protected, referenced or already shared image stops the transaction. Reinspect the records and the prior receipt on failure. Never add a second copy to resolve a conflict.

The current standalone guide-photo reference becomes a guide-plate reference to the same asset. Its previous revision stays in history. Verify one identical plate on the cliff and each route, the reviewed ordered problemIds, original URL attribution, and the unchanged separate digital publication and legend. Explorer reads each printed mark from the linked route. Digital ordinals do not establish a match.

## Historical routes

Use `webHistoryPanel` for one indexed marked panel on 1–64 public ROUTEs already recorded as HISTORICAL or DESTROYED. Follow steps 1–3 and use the exact capture, source, guide and route source subject of each historical decision. Inspect current records for revisions and ownership. All members must have the same direct parent, either the sector itself or a cliff in that sector. Keep the sector and any cliff out of the action list.

Use the webGallery AMEND structure above with one enrich action per member in the reviewed order. Supply a separate assessment per decision and bind each finding as above. For direct sector ownership use the sector ID and revision for both parent and sector. The first **route** edit supplies the whole panel. Every following route edit binds its own ID to the same parent and hash.

```js
members = [{id:routeId,revision:routeRevision,number:mark,subjectId}]
firstValue = {asset,caption,sectorRevision,parent:{id:parentId,revision:parentRevision},members}
firstField = "webHistoryPanel"
// For each additional member already included in members
nextField = "webLink"
nextValue = {parent:parentId,hash:asset.sha256,id:nextRouteId}
```

Use the actual mark string from this image. A missing record label stays missing. A conflicting, corrected or unverified label stops the operation. Each selected route gains the shared guide-plate digest and ordered member IDs with its own mark in the attribution. No parent changes, restoration, new label, inferred association or digital renumbering occurs. Existing or suppressed copies, active members, holds and stale revisions stop the entire request.

Check the receipt's webGallery members and each photo attribution. Read back the unchanged parent and the individual routes by ID. On mobile and desktop check the marked illustration, historical notice and absence of log and navigation actions. An unlinked reference stays available through the guide or parent without supplying a route topo.

## Verification

Use a trimmed public caption. Attribution includes it, the guide, the captured URL, gallery, entry and variant. The complete binding also retains the source and index digests and both media digests. PDF sourcePhoto and PDF panel inputs cannot substitute for a web capture.

Inspect `rock preview` rows for webGallery.asset, photo, members and resulting revisions. Only after your review use `rock publish` with the identical body. Inspect `rock receipt DELIVERY_SHA256`, current records, exact `rock photo UUID SHA256` bytes and Explorer. Stop on uncertainty. A stage or preview does not publish a record.
