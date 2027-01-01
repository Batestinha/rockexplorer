# Indexed web photographs

Use this AMEND for a marked photograph shared by a cliff and its routes, or for a photograph on one marked route under a cliff. One image per transaction. Only an explicitly identified standalone webPhoto can gain a shared legend. Existing providers, bytes, captions and mark identities remain intact.

1. Inspect the authorized capture and its asset-index.json. Use the SHA256 of the page JSON as SOURCE. Count both the gallery in galleries and the entry within that gallery from 1. Choose original for exact archived JPEG bytes, or image for the exact indexed JPEG rendition. A PNG original requires an explicit choice of image. No conversion or remote download occurs.
2. Run `rock gallery SOURCE GALLERY ENTRY original` (or use image) for read-only checks. Compare web, sha256 and byteSize with the reviewed entry. A service pin mismatch stops before staging. Report it for release verification.
3. Run `rock stage-web SOURCE GALLERY ENTRY original` with the reviewed variant. Keep the resolved stage response. Set asset to the entire assets[sha256] object including receipt and web. Keep run for staged. If queued, retrieve the same ticket using rock jobs. Check uncertain outcomes before resubmitting.
4. Use `rock record` for current sector, cliff and route revisions and the matching sources. The source subject can differ from the route ID. For webPhoto and webPanel use the route source's guide, sourceId and exact subjectId. Each route must cite the exact capture URL through an active contribution and have a verified printedLabel. For independent route citations see webSourcePanel below. The cliff need not cite the same page. A hold, pending edit, inactive route, changed parent or mismatching mark blocks the operation.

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

## One indexed original across independent route sources

Choose `webSourcePanel` for one additional original on a cliff and its explicitly reviewed active routes. Use steps 1–3 with `original` and the same webGallery AMEND envelope, cliff first, then one webLink per member in legend order. Include one packet and one stage run. Use the current importer digest. The packet's original is the archived **page** digest. For its public credit use the sourceId and guide (title if null) of a selected active citation with the exact captured URL. At least one such citation must back the credit. Other members can have independent sources, including a different URL or a null guide.

Read each current route with `rock record`. Choose its own complete sources entry, keeping every field, including nulls. Review the route identity against that source and separately review the route and printed mark against the indexed original. Supply SHA256 digests of those assessments as sourceAssessment and panelAssessment. The capture URL, the publisher, the name and the digital ordinal cannot establish either relationship by themselves.

```js
member = {id:routeId,revision:routeRevision,number:printedLabel,
          source:completeRouteSource,sourceAssessment,panelAssessment}
firstValue = {asset,caption,sectorRevision,parent:{id:cliffId,revision:cliffRevision},members}
firstEdit = {field:"webSourcePanel",assessment:cliffAssessment,value:firstValue,
             finding:hash([cliffAssessment,firstValue])}
linkValue = {parent:cliffId,hash:asset.sha256,id:member.id,panel:firstEdit.finding}
linkEdit = {field:"webLink",assessment:member.panelAssessment,value:linkValue,
            finding:hash([member.panelAssessment,linkValue])}
```

Build the usual enrich actions and review digest after computing all findings. A change to any member changes the cliff finding and every link. Use 1–64 unique routes and source subjects on this cliff. Each mark must be distinct and match both the route and its verified active contribution. A source must resolve uniquely by sourceId and subjectId with exactly the supplied fields. A withdrawn or ambiguous witness, a stale revision, a hold, a protected source, an existing or suppressed copy or a drawing using these bytes stops the whole panel. Reinspect the named record. Do not create a citation, change a mark or use webBind to get past a rejection.

Check preview and receipt webGallery on every row. Compare asset.web, both assessment digests in each ordered member, photo.problemIds, the same guide-plate ID and photo.versionId equal to `web-panel:` plus firstEdit.finding. Check existing source entries, drawings, lead media and other views independently. Explorer exposes the same association as media.revisionId and view.media.versionId. Compare the additional original, ordered legend, digital numbering and default view in both applications and a refreshed saved copy. An older copy can lack the new association.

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

## Indexed web maps for a region, area or sector

Use the gallery inspection and stage-web deposit in steps 1–3 above. The source digest belongs to the authorized archive page JSON. Choose `original` for the immutable archived JPEG, or explicitly choose `image` for the separately indexed rendition. Both hashes remain visible. Neither the old composite document nor a printed page number identifies a web entry.

Read the target and its sector and area with `rock record`. The sector must belong to this area. A region must own this area. Pick the target's active web citation with the matching page URL or publisher root. Use its sourceId, subjectId and guide (title if guide is null). A shared publisher root is only evidence of the publisher. You decide the exact page, image, meaning and placement.

Use the AMEND envelope above with one packet, one staged run, one action and one edit. Use current revisions and the active importer digest. The following notation names JSON fields.

```js
webMap = {asset,subjectId,order,caption,purpose}
value = {areaId,areaRevision,sectorRevision,mapId,webMap}
edit = {field:"sourceMapSpread",assessment,value,finding:hash([assessment,value])}
action = {recordId,revision,decision:"enrich",finding:edit.finding}
plan = {job,subject:"sourceMapSpread",comparison,sectorId,actions:[action]}
```

Choose a fresh mapId UUID, nonnegative order, explicit caption and purpose `OVERVIEW`, `ACCESS_DRAWING` or `HISTORICAL`. Set asset to the entire stage-web receipt entry. Supply neither views nor adjoin. No web map supplies navigation, permissions, safety or current access. Historical references are labelled in compact and expanded views.

For a **replacement**, set decision to `correct` and add `value.replacePage = {id,assetId,revision,hash,source}` before computing finding and review. Copy the complete current source object and use the exact media revision and sha256 as hash. Keep the existing order and use a new mapId. Only a sole public PAGE backed by the same active web contribution or exact provider snapshot can be retired. The old bytes and original evidence stay in history. Other cards and other records retain their own associations. Make each reviewed context a separate operation and refresh ancestry between decisions. Human corrections, holds, unavailable evidence and stale associations stop the operation.

Run `rock preview` with `{"packets":[packet],"staged":[run]}`. Inspect projection.rows[0].mapViews, replacedPage when supplied, and the complete projected hash. Expect one SOURCE_MAP with source.role WEB, purpose, caption, subjectId, receipt and source.web containing source, index, url, gallery, entry, variant, original and image. No PDF fields are added. Publish only the identical reviewed input through the usual signed operation. If interrupted, inspect the existing ticket and receipt first. Do not retry an uncertain publication.

Compare the receipt and fresh owner record. Check one current group, its exact digest and all unrelated references. Allow the public snapshot to refresh. Check Original guide map, the Map view selector when multiple views exist, attribution and exact image in both app entries and a refreshed saved copy. Recheck older downloads separately.
