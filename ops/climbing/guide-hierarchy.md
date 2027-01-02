# Signed guide hierarchy and restoration

Use the resident's mounted /library/guide-revision.mjs for the importer SHA256. Read the current public records, including archived identities, before planning. Only the authenticated reader chooses the source, physical identities, printed labels and facts. Supply the actual original file SHA256. Use canonical JSON with sorted object keys for all digests. A cached preview is historical. Refresh the records and use fresh request and scope UUIDs after any changes.

## Check review state

Send only `{"packets":[{"original":"<file SHA256>","inspect":[{"id":"<UUID>","revision":7}]}]}` to **rock preview**. Use 1–128 distinct current public IDs. Read projection.status for review, archived, marked, completion, humanCreated, confirmed, corrections (field names), pendingCorrections and guideIndexEvidence (active guide index claim hashes for a matching public source). This read-only form cannot be published.

* DELIVERY_REVIEW indicates a pending owner delivery matched to its recorded service decision. This status alone does not establish eligibility. Use /library/guide-review.md for signed inspection and acceptance of machine requests.
* PROTECTED_HOLD includes unknown provenance. PROTECTED_DRAFT preserves pending corrections. COMPLETION_HOLD is a withdrawn climb awaiting a replacement delivery. NONE only describes the review queue. Check the other flags too.
* A hierarchy packet never approves a review. Human archives, corrections to hierarchy, human-created targets, confirmations, marked review and unresolved holds block these changes.

## One atomic signed hierarchy packet

Use **rock preview**, then **rock publish** with the same `{"packets":[packet]}`. Supply one packet, 1–128 actions, one per changed identity. Keep the existing rockingest.guide-revision.v1 request, scope, original, importer, guide, sourceId, review, plan and edits fields. Set operation to AMEND. Both source and destination revisions are **before** revisions, including for a rock restored in this packet.

* plan is `{job,comparison,subject:"hierarchy",sectorId,context,actions}`. sectorId is the origin. job and comparison are SHA256 digests. context is `{revision,area:{id,revision},region:{id,revision}}` with the sector revision and its verified ancestors.
* For a move between two sectors, add `context.destination={sectorId,revision,area:{id,revision},region:{id,revision},request,scope}`. Both UUIDs must be fresh. This requests two independent Platform grants over the same manifest. A packet has one destination. All formations restored in it belong to that destination. For a single sector omit destination.
* Each action is `{recordId,revision,decision:"correct",finding}`. Its corresponding edit is `{field:"hierarchy",value,assessment,finding}`. Use a source assessment SHA256 for that identity. finding is SHA256 of canonical `[assessment,value]`. review is SHA256 of canonical plan. Findings must be distinct.
* For an automatic owner dependency event use `value={mode:"refresh",target:{id,revision}}`. Inspect projectionDependents on the record being restored. For each dependent whose projected audience will change, either restore or move that record explicitly if warranted, or use refresh with the restored target's before revision. A refresh predicts a revision-only event. Only the owner store can generate that event. Extra or missing events roll back the packet. This preserves the archived status, source and corrections of a neighboring child that stays archived.
* For an active climb use `value={mode:"move",from:{id,revision},to:{id,revision}}`. from is the current parent, including a direct sector. to is a verified physical record. A route or pitch requires a CLIFF. Include the route and all owned live pitches together. Keep separate neighboring listings separate. Labels are preserved unless adding a missing one as described below. Active sibling collisions fail. Archived refreshes keep their labels and stay in the exact dependency check without reserving an active slot.
* For an archived BOULDER or CLIFF use `value={mode:"restore",from:{id,revision},to:{id,revision},name,stage}`. Both parent references are its current sector. Use the exact retained name and the supported development stage justified by the source, DEVELOPMENT_STARTED or DEVELOPMENT_ADVANCED.
* For an archived PROBLEM or ROUTE use the same restore form with its old parent in from, the physical destination in to and an additional `listing:{printedLabel,grade,locationHint,processing}`. Use an owner grade object or null, a nonempty location description and the same five pending processing entries as a fresh guide index listing in location, photograph, line, access, container_maps order. See /library/guide-roped.md for later structured facts and verbatim readings.

Restoration requires a provable single legacy contribution withdrawn by the producer or the verified automatic retirement. A fresh signed listing can replace the completion marker from that exact retirement only. All other completion holds remain protected. Withdrawn originals stay withdrawn. Active moves require one current guide_index contribution from the matching guide and source. Existing galleries and corrections are checked for exact retention. If a former parent has explicit links to the child, review those links separately. Preview checks the bounded neighborhood. The locked owner rehearsal verifies the full graph and rejects any unexpected write, alias change or revision drift.

A revision-only outline reconciliation after withdrawal is allowed only with matching service actor, operation, decision, mutation receipt and unchanged state apart from the revision. Recheck all ancestry and target revisions after a reconciliation.

## Supply an absent printed label

Use the same hierarchy packet, action, assessment and finding rules above. Only an active guide_index child from the packet's guide and source is eligible. A label requires the verified original, a matching page and the current claim evidence. Use the original listing evidence hash from guideIndexEvidence for beforeEvidence. The page reference begins with the first 16 hex characters of original followed by a hyphen and the page identifier. Bind the exact child, observed printed text, source page and supporting evidence in your assessment. The signed finding covers the whole value including label.

* During a move add `label:{printedLabel,page,beforeEvidence}` to its value.
* After a move use `value={mode:"label",from:{id,revision},to:{id,revision},label:{printedLabel,page,beforeEvidence}}`. Both references must be the same current physical parent and revision. Use the current sector and omit destination. A label-only action does not move the route or its pitches.
* Supply the exact trimmed print, 1–24 characters. Existing record labels, existing source labels, even an explicit cleared correction, and pending or held targets are protected. Do not use the older climbing printedLabel edit for guide index children. Leave label out to retain the current mark on a move.
* Inspect projection.rows and use the exact previewed packet for publication. The owner checks active siblings across the full destination, including the owning route for pitch labels. A missing or extra refresh fails the transaction. Confirm the receipt and reread the record and gallery.

## New physical parents with new climbs

If every climb already exists, skip to the next section. Use **rock create** with the existing reviewed guide index v1 envelope and atlas-listings-v2. A new named CLIFF or BOULDER in draft.places has `{id,kind,name,parent,book,sha256,evidence,members}` with no rev. Reference a current sector and ancestors. The corresponding record follows the ordinary physical index schema, including unknown spatial precision, no point or media, grade null, and one file source with subjectId equal to the new UUID. Put parents first. Use the children's rock, parentId, climb.rockId and ROCK ownership. The owner rejects a matching historical rock. Restore its ID instead.

members lists the children's evidence hashes in draft order followed by any existing child witnesses in their order. evidence is SHA256 of canonical members. A witness in draft.existingChildren is `{id,revision,kind,rock,sector,name,label,book,sha256,page,evidence,beforeEvidence}`. Use the current owner revision and an active guide_index claim hash as beforeEvidence. The page starts with the first 16 file hash characters and a hyphen. Revised direct sector children can witness a parent. CREATE leaves existing records untouched and requires at least one actual new climb in the grant. After confirming CREATE, move existing children together via hierarchy AMEND.

On interruption use **rock receipt DELIVERY_SHA256** and compare the current owner revisions. Never resubmit an uncertain outcome. Stop on a hold.

## Creating physical parents when every climb already exists

Use one **rock preview** packet with no staged assets. Choose the exact authorized file, the matching guide and sourceId on the active child contributions, and one existing sector. Read each public child and use the read-only status check above for guideIndexEvidence. Check archived formations too. A matching archived identity requires separate restoration review.

Use the current rockingest.guide-revision.v1 AMEND envelope with fresh request and scope UUIDs and the SHA256 of /library/guide-revision.mjs as importer. Set plan.subject to **physicalParent**. Set sectorId and context on the plan exactly as for a single-sector hierarchy operation, including sector, area and region before revisions. Do not supply destination. Use one fresh stable formation UUID per action, revision 0 and decision enrich. Each matching edit has field physicalParent, the formation assessment SHA256, finding and value. As usual, finding is SHA256 of canonical [assessment,value] and review is SHA256 of the completed plan.

```json
{"kind":"<CLIFF or BOULDER>","name":"<reviewed formation name>","stage":"<DEVELOPMENT_STARTED or DEVELOPMENT_ADVANCED>","members":[{"id":"<current child uuid>","revision":2,"kind":"<ROUTE or PROBLEM>","name":"<exact current name>","label":"<verified printed mark>","page":"<first 16 file digest characters>-<sheet>","beforeEvidence":"<active guide index claim sha256>","evidence":"<fresh child assessment sha256>"}]}
```

Use the child's actual current revision. Supply the empty string for a genuinely unnamed record. The assessment for each witness binds the exact source location, mark, stable identity and reviewed physical relationship. Use the existing mark where present. Witness labels do not change records. Order members as reviewed. Include 1–128 distinct direct sector witnesses across the packet, at least one per formation. BOULDER accepts PROBLEM. CLIFF accepts ROUTE or PROBLEM. Use the exact authorized file and guide. This operation never consumes an unrelated climb creation.

For a title shared by several registered PDFs, each witness must match its own retained signed CREATE for the exact PDF. The signer checks the grant, owner history, active source, sector and listing evidence. An `atlas-listings-v2` listing carries its page. An older `book-inventory-v1` listing requires a separately verified page bound to its original evidence hash in the operator registry. Inspection selects the proof automatically. Neither a shared title nor an active contribution alone establishes the PDF.

If inspection stops, keep the delivery ID and child ID. An unregistered CREATE needs an engineering check for a retained signed index. A grant or mutation mismatch means the registered proof conflicts with owner history. A missing or conflicting book inventory page proof leaves the listing unverified. Do not supply a replacement page, use a sibling's evidence or replay a stopped request. After a proof update, refresh the direct child's owner revision and inspect with a new inspectionId. A child already moved under a rock is no longer a direct sector witness.

For a shared title or a direct witness affected by a signed ancestor move, check one existing witness with this read-only **rock preview** body before constructing the amendment. Use a fresh inspectionId to avoid cached results.

```json
{"packets":[{"original":"<authorized PDF digest>","inspect":[{"id":"<current child UUID>","revision":2,"formationSourceId":"<file source UUID on this child>","inspectionId":"<fresh UUID>"}]}]}
```

Check projection.status[0].formationSource for original, guide, sourceId, sectorId, page, beforeEvidence and the historical manifest hash. The page identifies the original index listing. Independently supply your reviewed member page within that PDF and fresh evidence. Source readback does not approve any placement or clear holds. Check the other status fields and all current ancestor heads. For an unchanged child with a unique registered title, ordinary inspection is still available.

After a sealed **placeTree** move of the sector or its area, use the same inspection with the current child revision. For a proven inherited change, `formationSource.ancestry` reports the child `revision`, the current `sector`, `area` and `region` as id and revision pairs, and `treeRevisions` on the child. Keep the original `beforeEvidence`. Use the current sector revision and the two current ancestor pairs in `plan.context`.

The proof requires the retained signed CREATE and continuous owner history through the requested revision (up to 128). Each copied area or region change must match a committed move from the same original, source, guide and sector, under the same service decision as the dependent edit. Proven machine stage changes and additive grade readings may coexist. A missing grant, stale head, changed listing, different ownership, hold or unexplained correction stops the proof. Inspect the reported record and revisions before preparing a new request.

Check projection.rows[].physicalParent.record and witnesses. Review the actual ancestry, source, typed identity and unchanged witness list. Publish the identical reviewed packet only after acceptance. The locked owner rechecks identity, name history, aliases, evidence, holds and revisions. It creates only the named formations, with unknown location, no media and no inferred access. Use rock receipt with the delivery digest on uncertainty. Read back the new IDs before doing anything else.

After confirming the parents, refresh revisions and use a **separate hierarchy AMEND** to move the chosen current children, including any required pitches. Use the hierarchy label evidence above only for missing marks. For a proven inherited change, the separate move can use a physical parent in that same sector. The new claim incorporates the current ancestry and replaces only the proven machine climb correction. Earlier revisions remain in history. If a move is held, the reviewed parent persists. Do not create a replacement parent or resubmit an uncertain publication.


## Choosing a web-sourced cliff

Inspect the retained identities and the archived evidence before choosing a parent. Use one registered original and its exact HTTPS capture URL in a dedicated packet without media. Restore one cliff at a time. Copied ancestry still requires the separate signed ancestry proof. Neither proposal moves a child. Read the resulting parent and revisions before any separate signed hierarchy move. Keep linked routes together.

* To restore an original CLIFF in place add webOrigin with capture and subjectId to its hierarchy restore value. Match the retained source subject, guide, source UUID, name, parent, URL and last active stage. The ordinary withdrawal and history proofs still apply. An unsupported or ambiguous withdrawal cannot establish a new identity.
* For a consciously chosen new CLIFF add webOrigin with capture to each physicalParent value above. Include subjectId on each sector-owned guide_index ROUTE witness. Match its exact source, revision and beforeEvidence. Use the first 16 hex characters of the original digest followed by a hyphen and the archive locator for page. A named witness without a printed mark may use label null. Inspect the projection for a fresh identity, unknown position and untouched children. Resolve collisions with active or archived formations and previously used witnesses before proceeding.

## Inspect protective history and restore a retired sector

Use the read-only **rock preview** inspect form above. Each status row includes protectionEvents, ordered transitions for stage and presentation corrections, completion, review and draft in the last 128 revisions. Each event has revision, field, origin, receipt and operation. Origin names known services or uses OTHER_SERVICE, USER or UNKNOWN. Missing predecessors cannot establish attribution. The receipt is a service request SHA256 when available. No user identity is returned. Absence of an event does not prove absence of a hold. Check the current flags. An old cached receipt will retain its old schema. Inspect a fresh subset of current identities if necessary.

Use one hierarchy AMEND as above. Reference the archived sector as sectorId with its current context and no destination. Include the sector itself as an action with this value (both references equal context.area).

```json
{"mode":"restore","from":{"id":"<area UUID>","revision":7},"to":{"id":"<area UUID>","revision":7},"name":"<exact retained name>","stage":"<verified previous stage>","retirement":"<stage receipt SHA256>"}
```

Only a verified retire-guide-remnants retired-source withdrawal of a public legacy sector qualifies. Use the supported stage from before the withdrawal. The owner checks the exact mutation, both snapshots, the uninterrupted history and the current head. Only a proven subsequent removal of the obsolete legacy derivation is permitted. The stage-only claim preserves access, location uncertainty, original sources, media and unrelated corrections. It grants no access or location approval.

* Include each chosen archived formation and climb as a separate restore action using the rules above. Use before revisions throughout. Leave other archived formations out. No moves or label changes in this packet.
* Account for every climb projecting the sector. For a dependent remaining archived, supply `{"mode":"refresh","target":{"id":"<sector UUID>","revision":7}}` with the sector before revision. This retains completion markers and presentation corrections. Include any other required dependency events. A missing, extra or non-revision-only refresh fails the transaction.
* For a restored climb only a matching collective retirement receipt and its exact completion marker can release that marker. A verified revision-only event from retiring the parent does not disqualify the climb. Independent holds, pending corrections, unknown withdrawals and human archives remain protected. Compare all preview rows and the exact affected IDs before using **rock publish**. Reread the sector, all descendants and original galleries after a confirmed receipt.

## Restore one withdrawn climb from an archived sector

Use a fresh read-only inspection of the climb, old physical parent and sector. Check the completion transition in the climb's protectionEvents. Supply its service receipt SHA256 as **plan.context.withdrawal**. A collective withdrawal can leave a container with no stage correction event. The owner checks its original withdrawal separately. A status flag alone cannot authorize restoration.

Use one hierarchy AMEND packet with the existing dual-sector grants. Set plan.sectorId to the archived origin. The exact context shape is

```json
{
  "revision": 7,
  "area": {"id":"<origin area UUID>","revision":4},
  "region": {"id":"<origin region UUID>","revision":2},
  "withdrawal": "<completion receipt SHA256>",
  "destination": {
    "sectorId":"<active sector UUID>","revision":8,
    "area":{"id":"<destination area UUID>","revision":4},
    "region":{"id":"<destination region UUID>","revision":2},
    "request":"<fresh UUID>","scope":"<fresh UUID>"
  }
}
```

Include exactly one correct action for the archived PROBLEM or ROUTE and one hierarchy edit. Use the climb restore value above with from referencing the archived physical parent and to referencing the active physical parent in the other sector. Supply before revisions, exact retained name, supported stage and full listing. Retain any existing printed label. Bind the original, observed mark, source location, stable identity and both placements in the assessment. The active parent must cite the packet guide and sourceId. Use the current importer, recompute finding and review, and compare the single projected row before publishing the identical packet.

All three archived identities must share the proven collective service retirement. The origin sector and rock are read-only dependencies. Independent holds, protected hierarchy edits, missing history, intervening decisions, an old gallery link or an active sibling collision block the move. Keep all other actions, including refreshes, out of this packet. Unexpected owner events roll back. After rock receipt confirms the exact climb revision, reread both parents, both sectors, the climb and the galleries. Never replay an uncertain result.
