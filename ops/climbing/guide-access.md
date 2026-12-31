# Signed place access amendments

For parking, trailheads, path membership, alternatives and arrival geometry use the signed walkingNetwork operation in /library/guide-cartography.md. Keep the restrictions and written navigation decisions below separate.

Use the current published sector UUID as the anchor. One signed request can amend that sector, its immediate parent AREA, or both. The resident chooses the statements and verifies the source. Refresh current public records, parent identity, rules, description and revisions before preparing the packet. Use one authenticated original per transaction. Keep the existing source UUID and guide identity for that original. The owner retains prior revisions, source contributions, media and the complete request including the assessment, original digest and grant.

Send `rock preview` one JSON object. The placeholders below describe types and are not values to submit.

```json
{"packets":[{
  "contract":"rockingest.guide-revision.v1",
  "operation":"AMEND",
  "request":"<fresh UUID>",
  "scope":"<another fresh UUID>",
  "importer":"<SHA256 of /library/guide-revision.mjs>",
  "original":"<authorized original SHA256>",
  "guide":"<source title>",
  "sourceId":"<source UUID>",
  "plan":{
    "subject":"placeAccess",
    "sectorId":"<anchor UUID>",
    "job":"<job SHA256>",
    "comparison":"<comparison SHA256>",
    "actions":[{"recordId":"<AREA or SECTOR UUID>","revision":1,"decision":"correct","finding":"<finding SHA256>"}]
  },
  "review":"<plan SHA256>",
  "edits":[{
    "field":"placeAccess",
    "assessment":"<assessment SHA256>",
    "finding":"<finding SHA256>",
    "value":{
      "sectorRevision":1,
      "description":"<complete revised description>",
      "navigation":{"status":"withheld","text":"<source-backed reason>"},
      "accessRules":[{"id":"<stable rule ID>","kind":"PERMISSION","text":"<rule text>","sourceId":"<source UUID>","evidenceIds":["<assessment SHA256>","<original SHA256>"]}]
    }
  }]
}]}
```

Replace both revision numbers with actual before revisions. Include one action and one edit in matching order per target. Use the same sectorRevision for both. SHA256 digests are lowercase hex. Hash compact UTF-8 JSON with recursively sorted keys and no ASCII escaping. Each distinct finding hashes [assessment,value]. Review hashes the plan. Bind job, assessment and comparison to the reader's supporting work.

## Value fields

Only sectorRevision is required on every edit. Omission retains a field. At least one real change is required per target.

* description replaces the complete trimmed text, including any legacy Access paragraphs. Keep unrelated context. Remove obsolete wording from the displayed description when superseding it. Historical readings remain in owner history. An empty string explicitly clears the description.
* navigation accepts {"status":"directions","text":"…"}, {"status":"withheld","text":"…"} or {"status":"clear"}. Clear removes the typed override, allowing legacy fallback. Withheld blocks fallback and shows the reason. The owner stores a source-bound SITE_PRACTICE using reserved ID rockingest:directions or rockingest:withheld. Do not send those IDs in accessRules. No parking, geometry, trails or path membership are edited.
* accessRules replaces the complete non-navigation list. [] explicitly removes those rules. Keep unaffected rules unchanged including their original evidence. Changed or new entries require a distinct stable id, text, kind, packet sourceId and evidenceIds exactly [assessment,original]. The total limit is 64 entries including navigation. Each text is 1–4000 trimmed characters.
* Supported kinds are CLOSURE, PERMISSION, SITE_PRACTICE and CAPACITY_LIMIT. Only CAPACITY_LIMIT takes capacity and requires {"maximum": integer 0 through 100000, "unit": one of CLIMBERS_PER_PLACE, CLIMBERS_PER_SECTOR, PEOPLE_PER_GROUP, VEHICLES}. Attach rules to the actual governing record. The unit does not relocate the rule.
* Optional properties are mandatory (boolean), reason, observedAt (ISO timestamp with offset), sourceDate (source wording), validFrom and validUntil (real YYYY-MM-DD dates in order), and recurrence {"start":"MM-DD","end":"MM-DD"}. Annual windows may wrap across New Year. Explorer shows the windows and scopes as recorded and does not infer that a place is open. It suppresses inherited written directions when a closure or withheld flag applies.

Check projection.rows for both revisions, hashes and the proposed access values. If the reader approves, use `rock publish` with identical JSON. Publication rehearses, checks the signed manifest again and commits atomically. Check finished and records, then verify the authorized detail and affected routes. For uncertain outcomes use `rock receipt DELIVERY_SHA256` before any further action. Never resubmit blindly. A stale record or anchor requires a fresh comparison. A pending review, hold, human confirmation or correction, or unresolved correction history blocks the affected change. The correction audit checks up to 512 revisions and requires continuous history showing the service origin. Missing authority or a mismatched original requires resolving the source first.

## Physical access

You can also target a current public BOULDER or CLIFF immediately under the anchor sector. Use one or two distinct actions in that sector per transaction. Use separate transactions across sectors. Use the same signed placeAccess envelope and correct decision. Supply the actual before revision for each formation. Bind the exact authorized file by original digest, unique edition file or title, sourceId, guide and the formation source subjectId. The target must still carry this active source.

Read both the sector and the targets with `rock record`. For each target, match its own `sources[]` entry with `kind: "file"` to the packet's `guide` and `sourceId`. Use the public formation ID in the action and the file entry's `subjectId` in the corresponding edit. Two actions can share an original and sourceId while having different subjects. Never derive a subject from the public ID or another target.

The broker must authorize the exact PDF digest. For legacy editions missing the catalogue authorization flag, the signer additionally requires one unambiguous edition match and one active, verified matching contribution per formation. An explicit denial, held original, ambiguous edition or withdrawn witness cannot supply that proof. A chapter with different bytes cannot substitute for the authorized original.

On a failed preview, inspect `rock receipt DELIVERY_SHA256` and check for a later successful projection or publication before preparing anything new. After a release refresh the importer hash, both revisions and the source bindings. Never replay a pending or uncertain publication. Verify each projected record ID, revision, access rules and evidence IDs separately.

For the edit value use

```json
{"sectorRevision":1,"subjectId":"<formation source subject UUID>","environment":{"condition":"LOW_TIDE_ONLY","text":"<source wording>","sourceDate":"<edition or date>"}}
```

Replace the example revision. The discriminant is LOW_TIDE_ONLY, TIDE_DEPENDENT or OTHER. The optional sourceDate describes the source. There is no tide calculation, current open status or routing instruction. The text is displayed as supplied. The owner stores one condition per source and type as a SITE_PRACTICE with reserved ID `rockingest:environment:<sourceId>:<condition>`, sourceId and evidenceIds [assessment,original]. The projection and owner readback expose these under accessRules. A subsequent edit of the same type replaces that statement. To withdraw it use `"environment":{"condition":"LOW_TIDE_ONLY","remove":true}` with the same original, refreshed evidence and revisions.

A formation also accepts the existing accessRules list for ordinary rules. Omit the list to preserve it. Exclude all reserved environment and navigation entries from the list, as the owner retains them separately. Keep every other source's rules unchanged. Description and navigation remain outside the formation operation. Only the addressed records advance. Verify both the formation and a direct child in Explorer. A confirmed rock, matching sector and published parent are required for inheritance. Retained offline packs require an up-to-date authorized snapshot containing those ancestors.

## Climb location notes

Use the same signed AMEND packet, plan subject `placeAccess`, current sector anchor and `correct` action. Send one or two distinct climbs under that sector with the same original, without mixing place edits. Use the climb UUID and current revision in each action. Each edit uses field `locationHint`, its own assessment SHA256 and the usual finding over `[assessment,value]`. Recompute the plan review. Example value with placeholder revisions and subject

```json
{"sectorRevision":1,"parentRevision":1,"subjectId":"<file source subject UUID>","role":"HISTORICAL_APPROACH","text":"<reviewed wording>"}
```

Use the current immediate physical parent revision, or the sector revision again for direct sector ownership. Choose the exact role independently of the text.

* `HISTORICAL_APPROACH` records a source observation.
* `APPROXIMATE_LOCATION` records an approximate location reference.
* `VERIFIED_NAVIGATION` supplies verified written directions. Explorer requires a resolved public access chain and suppresses these directions under closure or withholding. This creates no geometry, inferred route start or parking link.
* `CLEAR` omits text entirely. For example, use `{"sectorRevision":1,"parentRevision":1,"subjectId":"<file source subject UUID>","role":"CLEAR"}`.

For non-clear roles send 1–4000 trimmed characters. The original must match the current sealed RockSuite delivery, its sole active file contribution and the exact sourceId, guide and subjectId. Only a direct original note on a current public PROBLEM, ROUTE or PITCH with matching sector or physical parent is eligible. Inherited notes, unresolved claims, human climb corrections or confirmations, drafts and holds are protected. A prior signed note decision on the same source can be revised with fresh revisions and evidence, including after clearing.

Check `projection.rows[].access` for `previousHint`, `role` and `locationHint` (null when cleared), and the before and after hashes. Use the standard identical-packet publication and receipt workflow above. Read back `climb.locationHint` on the same identity. The field is absent after clearing. Otherwise its evidenceIds are assessment, original and `rockingest:hint:v1:<role>:<sourceId>:<subjectId>:<request>`. The original contribution and signed journal retain the evidence. The owner records a climb correction and leaves parent, spatial data, media and access rules unchanged. Unknown legacy roles remain unverified source notes. Refresh offline snapshots before comparing the rendered state.

## Independent notice or shared parking text

Use this dedicated form for one additional rule on a published AREA with a separate machine overlay, or a text-only correction on a linked PARKING. The ordinary placeAccess and walkingNetwork operations keep their existing limits. This form cannot submit a review, change directions, edit a sector, or change any geometry, membership, destination or approach. A draft can remain on a different linked sector. Never use a held or draft sector as the anchor.

1. Read the current public target, its parent and linked sectors. Use a current, unprotected child sector of the area. For parking it must also be in sectorIds. Request one read-only inspection using a fresh inspectionId and the authenticated original.

```json
{"packets":[{"original":"<file SHA256>","inspect":[{"id":"<target UUID>","revision":1,"accessSectorId":"<sector UUID>","inspectionId":"<fresh UUID>"}]}]}
```

2. Check projection.status[0].independentAccess. Compare scope.origin with the source, target, original and assembly. Read scope.dependencies including the anchor, parent, protected and archived records. Check scope.links and every relevant public branch. The seal binds these identities, revisions and states. It proves neither review eligibility nor the accuracy of the proposed change. Active holds, target drafts or confirmations, unresolved changed fields and unverified correction history block the transaction. An AREA overlay must be separately authenticated and cannot propose information. Inspection never returns draft contents.
3. Use a single placeAccess AMEND packet as above with one correct action and one edit. Use the edition title or file, sourceId from scope.origin.source and the current importer. Set edit.field to independentAccess. Copy sectorRevision and seal from independentAccess. Supply exactly one of the following values.

```json
{"sectorRevision":1,"seal":"<inspection seal>","notice":{"id":"<new rule ID>","kind":"<rule kind>","text":"<reviewed wording>","sourceId":"<source UUID>","evidenceIds":["<assessment SHA256>","<file SHA256>"]}}
```

```json
{"sectorRevision":1,"seal":"<inspection seal>","name":"<complete parking name>","description":"<complete parking description>"}
```

4. Bind the independent evidence in assessment, job and comparison. Recompute finding and review as above. Preview without assets. Check projection.rows[0].access including scope, seal, pendingPreserved, name, description, rules and sectorIds. A parking description alone does not disable routing. Only the resident decides whether the result serves the intended purpose.
5. For an approved decision publish the identical reviewed packet. Compare records[].independentAccess.seal, after and dependencies. Read the public target, protected records, status, affected journeys and refreshed offline results. If a dependency changed, inspect again with a fresh UUID and review the new scope. Check the exact receipt before any new action following interruption. A service overlay stays pending through this operation. Use guide-review.md separately for acceptance.
