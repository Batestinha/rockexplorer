# Reorganising the published climbing hierarchy

Use **placeTree** when the guide or the landscape calls for a different climbing region, area, sector or assignment. Review both inherited work and new work. Check where a visitor can actually find each place, including places invisible at ordinary map zooms. A point inherited from children does not establish a sensible boundary or the right region. Do not bend an existing region to fit unrelated arrivals. Review neighbouring places, guides and access together. The resident chooses identities, geography, names, splits and merges. No proximity threshold or list of example places decides membership.

**Creating a first sector under an existing area?** No existing sector or move is needed. See [First publication without a move](#first-publication-without-a-move). Use a standalone sealed placeTree decision if the roster is incomplete, or a signed guide-index branch to include new formations and listings in one transaction.

## Make and verify a decision

1. Read the current public graph and /library/guide-revision.mjs. Use /library/guide-hierarchy.md for review status, restoration and individual guide listing repairs. Use one authenticated original, the current importer SHA256 and fresh request and scope UUIDs.
2. Send one ordinary rockingest.guide-revision.v1 AMEND packet in `{"packets":[packet]}` to **rock preview**. Use `plan={job,comparison,subject:"placeTree",sectorId,context:{revision,seal:null},actions}`. For changes to an existing branch, anchor at its current sector and use its current revision. For a creation-only chain, anchor at the fresh sector UUID or the sole new area UUID with context revision 0. Use SHA256 for job and comparison.
3. For each direct decision set `action={recordId,revision,decision,finding}` and `edit={field:"placeTree",assessment,value,finding}` in matching order. Use a fresh UUID, revision 0 and enrich for a creation. Otherwise use the current revision and correct. Bind the source evidence, reasoning and proposed membership into the assessment SHA256. Use canonical JSON with sorted keys for `finding=SHA256([assessment,value])` and `review=SHA256(plan)`. Use 1 to 128 direct decisions. The software lists and binds all dependent changes separately.
4. Read **projection.tree.effects**. Check membership, access, physical ownership, all copied ancestry and every retirement. Change decisions and preview again if needed. Set context.seal to **projection.tree.seal**, recompute review and preview the sealed packet. Publish that identical sealed packet with **rock publish**. An unsealed preview cannot publish. If anything changes, refresh the graph and use a new request and scope. On interruption check the delivery receipt and all recorded revisions before retrying.
5. Check the public tree and map, siblings, emptied parents, source material, notices, parking and actual routes on foot. Use /library/guide-cartography.md to review points and borders of the old and new branches and the walking network. A new container starts with unknown geometry. Never treat a successful hierarchy transaction as completing its location or boundary review. Work across the catalogue and keep progressing on independent places while evidence is unresolved.

## Inspect a blocked move

If an unsealed `rock preview` stops at tree protection, use `rock receipt <delivery>` with that exact delivery digest. The failed receipt keeps `finished:false` and `changes:[]`. It has no seal. Read `treeConstraints.review` for the effective plan digest after any authorized revision refresh. `total` counts blocked records. `rows` lists the first blocker per record in ID order, limited to 128 records. A null ID means the identifier was withheld because it was not a UUID. An earlier failure such as a hold or stale reference may stop before this check. Older receipts stay unchanged.

Compare each public record's `id`, `kind` and `revision` with fresh readback. `changed` lists the proposed paths, for example `climb.areaId`. `field` identifies the protected field when known. A whole climb correction can block a change even when its historical keys differ from the proposed paths.

* `HUMAN_OWNED` identifies a human-created record. `CONFIRMED` protects a confirmation. For climb confirmations, `keys` lists the known confirmed subfields.
* `HUMAN_CORRECTION` identifies a user transition of the climb correction. `eventRevision` identifies the event. When available, `keys` lists public climb keys that changed across that event, including removals. An empty list means no visible key changed. It gives no permission to overwrite the correction.
* `HISTORY_UNAVAILABLE` means missing or stale field history. `MACHINE_PROOF_UNAVAILABLE` means an event lacks sufficient machine evidence. Neither establishes human authorship. Missing keys mean the comparison was unavailable.
* `PHOTO_SCOPE` means the verified photo history cannot support this particular change. Only copied area and region ancestry can follow an unchanged sector through that proof.

Keep protected records intact. Investigate missing evidence using the delivery, record revision and event revision. Never clear a correction or confirmation to obtain a seal.

## Decision values

A `to` reference is `{id,revision}` using the destination's revision before the packet, including zero for a new identity. Action order is immaterial.

* Create with `{mode:"create",kind,name,description,stage,to}`. Use REGION with null parent, AREA under REGION, or SECTOR under AREA. Use SCOUTED, DEVELOPMENT_STARTED or DEVELOPMENT_ADVANCED according to evidence. When using an existing sector as anchor, connect each creation to a move or merge. For a fresh anchor, create one area under an existing region or the sector and any missing ancestors.
* Split or move with `{mode:"move",kind,to}`. Move the anchor's AREA into a REGION, the anchor SECTOR into an AREA, or selected BOULDER, CLIFF or directly sector-owned climbs without rocks to another SECTOR. Create any necessary destination levels in the same packet. Move complete rocks for attached climbs. A route's pitches follow its ownership. PARKING, PATH_SEGMENT and APPROACH can be assigned explicitly to a new AREA or REGION. Inspect shared links and choose their intended parent explicitly where necessary.
* Rename the anchor or either ancestor with `{mode:"rename",kind,name}`.
* Consolidate a REGION, AREA or SECTOR with `{mode:"merge",kind,to,retirement}`. Choose a surviving place of the same kind. Review and retain relevant source text, access restrictions, photographs and other material on the surviving branch before retiring the old container. Bind your disposition of that content in the retirement SHA256. The old identity and its material remain in archived history. This does not copy content or create an alias. Live children are reassigned and sector references follow a sector merger.
* Any move or merge **into a different sector** requires the second Platform grant. Add `context.destination={sectorId,revision,area:{id,revision},region:{id,revision},request,scope}`. Use two more fresh UUIDs. For a newly created destination sector use revision zero and null for both area and region here. Its creation actions specify its actual parents.

Never write dependent climbs by hand to duplicate a tree decision. The owner recalculates those links under its write lock and verifies the seal, aliases, full graph, exact changes and readback. A changed or protected dependency must be resolved at its source. Preserve human corrections and holds. Report unsupported evidence or software gaps with a reproducible preview and carry on with unrelated work.

## Locate and organise in one publication

In placeTree, create, move and rename decisions may include `geometry={basis,precision,horizontalUncertaintyMetres,point,footprint}` as part of value. Supply the same GeoJSON and evidence conventions as cartography. For a region, area or sector supply a GeoJSON Point with precision and supported uncertainty or an explicit unknown. Always set `footprint` to null for these kinds. This leaves historical outlines untouched. Explore computes the tint from the rocks in the group. Missing geometry on an existing place preserves what was stored. A new place with no geometry remains unreviewed. A deliberate unknown uses null point, footprint and uncertainty, basis unknown and precision UNKNOWN. It suppresses automatic placement. Review inherited geography first. Never turn provisional browsing evidence into navigational guidance.

For a separate location within the same branch use `value={mode:"locate",kind,geometry}` on the anchor, either ancestor or a physical rock in the anchor sector. A rock needs its own point unless you explicitly withdraw its previous observation as described below. Include geometry on a move to change both at once. For parking, paths and approaches, use `mode:"walk"` plus the complete walkingNetwork value from guide-cartography.md inside the placeTree edit. Keep the original anchor revision. Retain the source-bound walking comparison and complete connected references. Walks follow the anchor's amended parent in this transaction. Use separate packets for a different walking sector.

Review projection.tree.effects including changed geometry, membership, access and cascaded records. Check the final sealed preview. The content digest compares complete states except record revisions so a proven administrative revision can be safely resealed. The exact seal still includes all revisions. After publication independently inspect the stored record, map, walking access and displaced neighbours.

## Branch moves and access review

Use a single packet and one genuine source sector for the branch. For example, the following are two matching edit **values** in a sector split. The first action uses a fresh area UUID and revision 0. The second uses the current sector UUID and its exact revision. Replace all placeholders with reviewed data. Access and geometry are optional.

```json
[
  {"mode":"create","kind":"AREA","name":"<name>","description":"<description>","stage":"SCOUTED",
   "to":{"id":"<destination region UUID>","revision":4},
   "access":{"accessRules":[{"kind":"PERMISSION","id":"<rule ID>","text":"<reviewed statement>",
     "sourceId":"<packet sourceId>","sourceDate":"<source date>",
     "evidenceIds":["<creation assessment SHA256>","<packet original SHA256>"]}],
     "navigation":{"status":"withheld","text":"<reviewed reason>"}}},
  {"mode":"move","kind":"SECTOR","to":{"id":"<fresh area UUID>","revision":0}}
]
```

Use the placeAccess rule and navigation formats in /library/guide-access.md. Only a new AREA receiving the anchor sector accepts this optional access object. Omit it to create the area without rules. The owner preserves rules on the old area and on the moving sector. Review the change in inherited rules explicitly. For a move between existing areas, use just the second edit with the receiving area's current revision. For an AREA move, use the same move shape with kind AREA and a REGION destination. A new REGION uses create with to set to null. Use a separate rename decision for an existing ancestor. Each record appears once per packet.

Inspect projection.tree.accessScopes for each changed sector path. Before and after lists run from sector to region with each owner's id, revision and local accessRules. Check inherited restrictions and local overrides. The seal covers unchanged descendants, affected walking links and old and new parent scopes. The dependencies count excludes writes. Only effects should produce revision events. Refresh the importer and preview again if a seal or dependency changes. After publication compare rock receipt with effects, reread the same IDs and inspect the new and old browse paths, map, counts, access and scoped search results. Refresh downloaded areas to inspect the new branch offline.

## First publication without a move

Choose one of the following signed operations. Check the archive-inclusive catalogue, current parent records, access, source and intended names first. Reuse an existing identity through the hierarchy workflow if appropriate. Both operations preserve existing parent records, corrections, media and map ownership. Resolve conflicts against current evidence. A hold, a draft, a stale parent or an archived collision can prevent creation.

### One new area under an existing region

For an authorized original, put the fresh AREA UUID in both plan.sectorId and the only action's recordId. Use context revision zero, seal null, action revision zero and decision enrich. Create the AREA with to set to the existing REGION UUID and its current positive revision. No destination, access edit, parent write or sector is needed. Inspect the single revision-one effect and the AREA to REGION access scope. Use both previews and the signed publication procedure above. Use a separate first-sector decision later if warranted.

For independently reviewed public observations outside the Library, use **rock facts** as documented in /library/DECISIONS.md. Keep its exact returned envelope including the factual digest for each preview and publication. This path also binds a later childless placement or empty-creation archive to the original contribution and receipt.

### A new sector and optionally its missing ancestors

Use this form when there are no initial listings to publish or when a sealed parent preview is needed. Use the normal **placeTree** AMEND packet above with the exact authorized original, guide and sourceId. The new sector UUID is the only plan.sectorId. Set context to `{"revision":0,"seal":null}`. All actions use revision 0 and decision enrich. Supply one create per missing container, one to three actions in total. No destination scope or existing-record action is allowed. For a current AREA, use exactly one action. Its recordId equals plan.sectorId. The following example is the **edit value** for an explicitly reviewed unknown location. Replace the placeholders and illustrative revision with reviewed values. Choose the stage independently. Omit geometry if no location assessment has been made.

```json
{"mode":"create","kind":"SECTOR","name":"<reviewed name>","description":"","stage":"SCOUTED",
 "to":{"id":"<current area UUID>","revision":6},
 "geometry":{"basis":"unknown","precision":"UNKNOWN","point":null,"footprint":null,"horizontalUncertaintyMetres":null}}
```

Check the first preview for one effect at revision 1, the intended parent and the access path through the existing area and region. If the owner asks for a move or merge, check that the anchor and action share the fresh UUID and both revisions are zero. The existing area revision belongs in to.revision. A collision, hold or changed ancestor requires fresh inspection. Never create an alternate identity to get around a conflict.

The following synthetic values create an area and sector under a current region.

```json
[
  {"mode":"create","kind":"AREA","name":"<area>","description":"","stage":"SCOUTED",
   "to":{"id":"<current region UUID>","revision":4}},
  {"mode":"create","kind":"SECTOR","name":"<sector>","description":"","stage":"SCOUTED",
   "to":{"id":"<new area UUID>","revision":0}}
]
```

For a new REGION include its own create with to null and use its UUID with revision zero in the area. For a current AREA supply just the sector pointing to that area's current revision. Geometry is optional on each create. Use the geometry form above for a deliberate unknown or reviewed location. Review projection.tree.effects and accessScopes, including the inherited path. The seal binds the complete current ancestry. Refresh the seal and review hash as in steps 3–4. Check the sealed preview again and publish only that decision. Verify the receipt and rock record for all new IDs. Subsequent listings use the normal guide index with the actual current sector and ancestors. Refresh all three current place references including rev, omit draft.branch and submit only the new records. Do not send the sector creation again.

### A new branch with initial listings in one transaction

Use `rock create @request.json` with the usual object containing draft and records. This is a publication command. It runs validation and a locked rollback rehearsal before committing. The separate rock preview command applies to AMEND. There is no separate CREATE preview command. Do not use a trial submission for inspection.

Use draft.contract **rocksuite.reviewed-guide-index.v1**, reader **atlas-listings-v2**, a fresh idempotencyKey UUID, places, climbs, held, inventory (climbs length plus held) and recordsSha256 (SHA256 of compact recursively sorted UTF-8 records JSON). Add this draft member for one exact authorized file.

```json
{"branch":{"guide":"<guide>","original":"<file SHA256>","sourceId":"<source UUID>"}}
```

* Include every ancestor in places. Current REGION and AREA references use {id,kind,name,parent,rev} with the current name, parent and revision. A region's parent is null. Each new SECTOR must have initial listings. Each new AREA contains a new sector and each new REGION contains a new area. Supply no rev on fresh places. Supply no existingChildren, mapSha256, aliases or retired predecessor. Use at most 4800 new records.
* For a new container use {id,kind,name,parent,book,sha256,evidence} and optional basis. Use the immediate parent UUID or null for a region. Evidence is the independent assessment SHA256 for that identity and source. For each new BOULDER or CLIFF use the ordinary formation row with members in draft.climbs order and evidence equal to SHA256 of the compact JSON members array. The members are listing evidence digests.
* Each new row has exactly one records item {id,aliases:[],contribution:{key:"guide_index:<id>",revision:1,withdrawn:false,claimIds,fields}}. Use claimIds [evidence,original] for a new REGION, AREA or SECTOR and [evidence] for a rock or listing. Every new row uses the same book and sha256 as branch.guide and branch.original. Each fields.sources array contains one file reference with that guide and sourceId, subjectId equal to this row's id, and url null.
* For each new place including rocks use the following fields shape. Replace placeholders, including parentId. Container stages may also be DEVELOPMENT_STARTED or DEVELOPMENT_ADVANCED. A new rock uses DEVELOPMENT_ADVANCED and an empty description. Append no unrelated assets or navigation links.

```json
{"kind":"SECTOR","name":"<sector>","parentId":"<area UUID>","description":"","stage":"SCOUTED",
 "visibility":"PUBLIC","generated":false,"grouping":{"membership":"EXPLICIT","nameComponents":[]},
 "spatial":{"point":null,"footprint":null,"precision":"UNKNOWN","horizontalUncertaintyMetres":null,"evidenceIds":[]},
 "sources":[{"kind":"file","guide":"<guide>","sourceId":"<source UUID>","subjectId":"<sector UUID>","url":null}],
 "sectorId":null,"sectorIds":[],"parkingId":null,"segmentIds":[],"line":null,"grade":null,
 "media":[],"characteristics":[],"establishment":[]}
```

Optional container geography uses the cartography point, null footprint, precision and uncertainty in fields.spatial. Put basis on the corresponding draft.places row and set spatial.evidenceIds to ["rockingest:cartography:v1","basis:<basis>",evidence,original]. An explicit unknown uses basis unknown and the nulls above. Omit basis and leave evidenceIds empty for an unreviewed location. No placement authorizes navigation.

For a new BOULDER or CLIFF in this branch, decide each position independently. Omit basis and positionEvidence and keep the empty UNKNOWN spatial object above when no position was assessed. To record a review, put basis and positionEvidence on that rock's draft.places row. Use the SHA256 of the independent location assessment for positionEvidence. Keep the members digest in evidence and keep claimIds [evidence] unchanged. In fields.spatial set evidenceIds to ["rockingest:cartography:v1","basis:<basis>",positionEvidence,original].

For a location use a GeoJSON Point in longitude, latitude order, null footprint and basis documented, inferred or field-verified. Choose PRECISE, APPROXIMATE or SKETCH and give the supported horizontalUncertaintyMetres, which is required for PRECISE. For a reviewed absence use basis unknown, precision UNKNOWN and null point, footprint and uncertainty. Supply no gps or measurement. Do not copy a container point onto a rock. Listings keep their own empty spatial object. Verify the stored point, precision, uncertainty and evidence on each rock after creation. Placement does not certify access or navigation.

Use /library/guide-roped.md and /library/guide-index.mjs for listing fields. Reference the new sector and exact area, region and optional rock UUIDs in the climb. Match label to printedLabel, preserve the original sourceKey and sheet reference, and use null grade in both places when unknown. No reading or locationHint is needed for an absent observation on this branch form. Keep the five processing entries. Include raw observations where present. A printed mark can identify an unnamed route on a CLIFF. Keep name empty on both the listing and record, preserve label and printedLabel, and give each pitch its own listing and evidence. Set routeRevision to 0 for a route created together with its pitches. Bind each pitch to that route with routeId and fields.climb.routeId. Keep the cliff as physical parent. Preserve the reviewed order in fields.route.pitchIds. Include pitch evidence in the cliff members array in draft.climbs order. Check the distinct owners when pitch labels repeat across routes.

After publication check rock receipt with the exact delivery digest before considering any retry. Verify all IDs and revision 1 events, compare rock record and rock coverage with the reviewed placement and check Explorer membership, labels and access independently. Later reconciliation can advance head revisions. A missing reply alone does not establish failure.

# Reviewing a place tree across branches

Use the authenticated AMEND packet, source and scope from /library/guide-tree.md. Get the live importer SHA256 from /library/guide-revision.mjs. Use fresh request and scope IDs. Never reuse a previous signature after changing a manifest. Keep each action and edit in the same position in their arrays.

* Create missing REGION, AREA and SECTOR parents with mode create, revision 0 and decision enrich. Use to null on a REGION. Supply the actual parent id and revision for each other level. A new sector can anchor a new chain with context.revision 0. For a new branch with listings see the guide index branch form in guide-tree.md.
* To reassign a live sector, anchor at that sector and use value `{"mode":"move","kind":"SECTOR","to":{"id":"<area UUID>","revision":4}}` with its exact current action revision and decision correct. Substitute the current destination revision or use zero for an AREA created in the packet. For an AREA move anchor at a sector in the AREA and target a REGION. REGION has no higher parent. Use the signed destination scope in guide-tree.md for transfers into another sector.
* To consolidate into a reviewed successor use merge. To archive without selecting a successor use `{"mode":"archive","kind":"SECTOR","retirement":"<SHA256 of reviewed disposition>"}`. The latter also supports AREA and REGION on the anchor path. Explicitly account for access, source maps and other material. Every live child and walking reference must be clear of the retiring place by the end of the transaction. No implicit cascade. Archive preserves identity and history. The separate historical restore proof in /library/guide-hierarchy.md does not automatically authorize reversal.
* To add an independent source reference use an alias-only packet with one current REGION, AREA or SECTOR on the anchor path, decision correct and value `{"mode":"alias","kind":"AREA","key":"<SHA256 of stable source reference>","alias":"<derived UUID>"}`. The original must already be a source of that place. The exported function treeAlias(sourceId,key) from /library/guide-revision.mjs computes the alternate ID. Equivalently take lowercase hex SHA256 of compact JSON ["rockingest.place-alias.v1",sourceId,key] as h and join h[0:8], h[8:12], "8"+h[13:16], "a"+h[17:20], h[20:32] with hyphens. Review the association in assessment. This adds an owner lookup reference with a retained revision event and unchanged canonical ID. It cannot redirect an existing link, claim another record, rename anything or restore a retired sector. Use the canonical UUID for subsequent writes.

Compute finding from the canonical [assessment,value] and review from the canonical plan. Use rock preview with context.seal null. Compare projection.tree.effects, dependencies and accessScopes before and after. Maps identify the owning level, asset, page, printed page and role. Reparenting retains original maps on their owners. Use sourceMapSpread separately to assign source maps. Review inherited access and shared walking links independently. No location or access is inferred from a move.

For an unchanged physical sector the owner can update copied climb areaId and regionId across verified photo-service corrections. Inspect effects[].preservedPhotoCorrections for event revisions and changed field names. These are historical keys, not permissions to edit those fields. This proof never permits moving a rock or reassigning a route to another sector. A rejection identifies a public climb, revision and protection category. A missing receipt leaves the correction unresolved. Do not retry by clearing the correction, media, holds or confirmations.

Copy the seal into context, recompute review and preview again. Publish only the identical reviewed sealed packet via rock publish. Read rock receipt for the exact delivery before considering a retry. Compare every effect with a fresh rock record by canonical ID, the alias receipt if applicable, both old and new browse paths, map sources, inherited rules and refreshed offline membership. A projection or transaction receipt alone does not establish a rendered result.


## Retain a formation and withdraw its position

For an existing BOULDER or CLIFF in the anchor sector, a locate or move decision may use the explicit withdrawal geometry in guide-cartography.md. Put withdraw inside geometry. Use the same signed preview, dependency seal and exact revision checks as for any other tree change. Keep geometry absent when only changing ancestry.

One transaction can include multiple affected formations originating in the anchor sector. A second grant covers a move destination. It does not delegate changes to formations already in that other sector. When origins differ, use a separate signed request for each origin, refresh the tree and revisions between requests, and verify shared ancestors and affected approaches again. A parent viewport never establishes a ground position.

When the provider has retired the formation source, see **Withdraw a retained position after a provider retires its source** in guide-cartography.md. This variant binds an unchanged child listing, original, shared photo and provider receipt. Use only locate actions in the same branch and seal the entire projection.

For a withdrawal, check the exact previous observation against `rock record` and inspect spatial history as described in guide-cartography.md. An unresolved spatial, sources or parentId finding identifies the affected rock and revision. Keep the conflict visible for separate review. For a tree change the seal binds the origin ancestry, dependent climbs and explicitly linked walks, including partial destinations, legs and parking. A changed dependency requires a fresh preview. Withdrawing a position does not itself change a walking destination. Check the receipt, original citation and earlier revision, then compare the refreshed saved view with online discovery and directions. A device with only older copies needs to receive the new revision.

An atomic reorganisation with withdrawals from several origin sectors would require a multi-origin contract. It would have to bind one authorized original and assessment per target, each origin and destination grant to the same manifest, and each target to its pre-change sector. Both preview and owner would need to seal the union of affected branches and their revisions, reject duplicate or conflicting effects, and commit all changes with one receipt or roll back together. The current two-scope request cannot express this. If atomicity across origins is necessary, keep the operation pending.
