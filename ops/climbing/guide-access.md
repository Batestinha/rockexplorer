# Signed place access amendments

For parking, trailheads, path membership, alternatives and arrival geometry use the signed walkingNetwork operation in /library/guide-cartography.md. Keep the restrictions and written navigation decisions below separate.

Use the current published sector UUID as the anchor. One signed request can amend that sector, its immediate parent AREA, or both. The resident chooses the statements and verifies the source. Refresh current public records, parent identity, rules, description and revisions before preparing the packet. Use one authenticated original per transaction except for the explicitly bound historical chapter below. Keep the existing source UUID and guide identity for that original. The owner retains prior revisions, source contributions, media and the complete request including the assessment, original digest and grant.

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

## Cite a public authority separately

Use the resident notice assessment procedure in the reader TOOLS.md. A placeAccess edit may carry one `noticeCitation` in its value alongside the usual sectorRevision and formation subjectId where applicable. A citation-only edit advances the exact owner revision and journal while preserving all fields, corrections and contributions. A new or amended statement may carry its citation in the same edit. Preserve other sources. Keep normal accessRules, environment and navigation semantics. Written directions are outside this operation.

Supply the assessment result unchanged. Its public fields are recordId, ruleId, ruleSha256, authority, reference, url, observed and evidenceSha256. The SHA256 of the entire final typed rule includes every date, sourceId and evidenceIds. The separate observation names the same approved original and source. Its date describes consultation. A changed rule loses the old attribution. To correct a reference, use a fresh assessment and revision with a new binding. No guide or URL is inferred from the statement.

Inspect the exact signed projection, access.noticeCitations and access.accessRules, the verified receipt and the current owner. Explorer detail carries details.noticeCitations and embeds citation with each applicable inherited accessNotices rule. Saved scopes use the loaded owner when present. A missing verified source remains distinct from the catalogue reference.

For release, preserve site importer overrides. Review guide-notice-authority.patch against the active projector and verifier. Install together with the reader notice admission, owner schema, importer, Explorer projection and unified client. Rebuild proof pins. Qualify positive and negative signed rehearsals before enabling use. Older strict owner binaries cannot read states carrying noticeCitations. After first use retain a compatible owner and immutable proof during any rollback.

For ordinary file-backed citations every target must carry one active matching file reference and contribution. The registered title or filename must resolve uniquely to the broker-verified original. An explicit denial, ambiguity, changed subject, conflicting claim digest or existing evidence for another file stops the amendment. Legacy single-assessment index entries rely on the unique registry match. The isolated projection uses the operator preflight result and the transaction uses the authenticated grant for the same manifest. A registered web original additionally requires the separate verified web access release.

A notice may have several dated references. Include an optional ordered `supporting` array in the private notice assessment with one to seven additional objects containing exactly authority, reference, url and observed each. List every distinct public URL separately in the same decision evidence. Each page must pass the same URL, date, archive and hold checks. Copy the complete returned noticeCitation. The evidence digest covers the entire set. Review all links on replacement.

For an existing signed AREA or SECTOR rule backed by a RockSuite delivery, the same chapter may have several subject IDs and its title may recur across chapters. Use the actual sector anchor of the prior amendment and a single placeAccess edit. The complete value is `{"sectorRevision":R,"noticeBasis":"delivery","noticeCitation":C}` where R is the current anchor revision and C is the assessment result. This includes `rockingest:withheld`. Do not send navigation, description, accessRules, media or another edit. Keep the approved original digest, sourceId and guide unchanged. Keep every other rule and the whole statement unchanged. The owner checks one active contribution, every file subject, the sealed origin and current source delivery, continuous source history and an exact prior signed assessment within 512 revisions. Missing, ambiguous or protected history stops the operation.

Apply the site patch to the staged authority root including project.py. Install the matching reader ports/notice_source.py byte for byte as authority/ops/notice_source.py before sealing inputs. Run guide-notice-source-check.py from that staged root in isolated credential-free QA. Verify the importer delta at both placeAccess and the authenticated transaction history setup. Preserve site overrides. When also releasing registered web access, follow guide-access-web-release.md for the combined importer check.

For a delivered legacy PDF where every active subject has a null guide, keep the exact historical filename in packet.guide. Add `noticeEdition` to the delivery-only value above with the distinct canonical edition.title from the authorized registry entry for packet.original. Include it in the finding and manifest. The registry must contain one explicitly authorized entry for the digest, a unique edition label and no competing filename. Only the title on the actual owner and its unchanged claim, sealed delivery and prior signed access assessment can establish the filename. The sector anchor remains mandatory. This does not register an alias or change catalogue data.

For delivery-backed attribution apply guide-notice-delivery-authority.patch once **after** guide-notice-authority.patch on the staged authority. Use the delivery-aware reader and matching notice_source.py, importer, projector, owner schema and unified viewer together. Verify the noticeDeliverySQL template and its locked transaction call against the same staged importer. Test a multi-subject withheld rule and a stale or withdrawn source. After a supporting list is stored, retain an owner version that accepts it on rollback.

Run guide-access-check.mjs beside the staged importer with CHECK_NOTICE_PROJECTOR=1 and the same importer and projector mounted under /proof. This checks both a new statement and a citation-only amendment against the projected owner state. The signer fixture simulates the committed response. Also qualify the signed transaction, grant retirement and recovery in isolation before activation.

Older signed factual advisories have a fixed, ordered observation list. Explorer shows the exact dated notice links and identifies additional catalogue observations separately. Only the complete generated format on a matching owner and advisory is eligible for compact presentation. This does not assign an issuer to a host. Other text stays verbatim.

## Regional parking from a manual import

Use this form for a single existing, unparented manual PARKING with retained sector links and a documented facility association to an additional exact AREA or SECTOR. The only change to its public record besides revision is filling the empty parent with the common root REGION. The owner stores the resident reading separately. It preserves the manual name, text, provenance, capacity, point, uncertainty, source fields and ordered sector links. A subsequent correction of this reading keeps that same region and facility target. No route, sector membership, opening status or permission follows from a reference.

Read the lot, all sectors, both branches and the region with `rock record`. Choose a retained anchor sector. Use `rock preview` with the authorized PDF digest, the actual lot revision, an exact proposed target and a new inspection UUID.

```json
{"packets":[{"original":"<PDF SHA256>","inspect":[{"id":"<lot>","revision":1,"accessSectorId":"<anchor>","facilityTargetId":"<target>","inspectionId":"<fresh UUID>"}]}]}
```

Check `projection.status[0].regionalParking`. Its scope gives origin (immutable manual import digest and revision), previous reading, parent, links, anchor, target and dependencies. Review every dependency, including any outside the grant set. The migration must match the imported point and links and have a continuous audit. A draft, hold, confirmation on the lot, unknown intervening edit, redirect, missing evidence or current walk or route use blocks adoption. Never substitute a different identity. Reinspect with a new UUID if a revision changes.

Use the AMEND envelope above, with packet.original, guide and sourceId matching an active PDF citation on the target or, for a sector, its parent area. Check the citation with the map source inspection in guide-map-document.md. Set plan.subject to `placeAccess`, plan.sectorId to the retained anchor, and use one `correct` action with the existing lot UUID and revision. Set edit.field to `independentAccess`. The two JSON objects below are plan.context and edit.value for the shape with two retained sectors in one area and an additional AREA. Replace placeholders and revisions. The primary request and scope cover the first member. For **every** other member use a fresh request and scope in the same order. The v1 sectorId slot names the exact member even for an AREA or REGION.

```json
{"parkingScopes":[
  {"sectorId":"<second sector>","request":"<fresh UUID>","scope":"<fresh UUID>"},
  {"sectorId":"<retained area>","request":"<fresh UUID>","scope":"<fresh UUID>"},
  {"sectorId":"<target area>","request":"<fresh UUID>","scope":"<fresh UUID>"},
  {"sectorId":"<region>","request":"<fresh UUID>","scope":"<fresh UUID>"}
]}
```

```json
{"seal":"<regionalParking.seal>","sectorRevision":1,
 "members":[{"id":"<anchor>","revision":1},{"id":"<second sector>","revision":1},
   {"id":"<retained area>","revision":1},{"id":"<target area>","revision":1},{"id":"<region>","revision":1}],
 "regionalParking":{"regionId":"<region>","targetId":"<target area>","witnessId":"<target area>",
   "identity":"<same-facility assessment SHA256>",
   "history":{"text":"<historical observation>","assessment":"<historical assessment SHA256>",
     "original":"<historical PDF SHA256>","guide":"<registered historical edition>"},
   "visiting":{"status":"UNKNOWN","text":"<current uncertainty>","assessment":"<visiting assessment SHA256>"}}}
```

Use exactly the distinct dependencies with member true, anchor first, up to 32. For a SECTOR target include both it and its area, set targetId to that sector and witnessId to the actual citation holder. Set sectorRevision to the anchor revision. Each text is 1–4000 trimmed characters. The manual import remains separately identified. When relying on that history alone omit history.original and history.guide together. If supplied they bind an additional authorized PDF, independently rehashed and checked for holds. Visiting is a separate resident assessment of uncertainty. Keep distinct hashes and private supporting material. Only publishable wording belongs in the text fields.

Bind the entire value with finding and the whole plan with review as above. Submit one packet, no assets. Inspect `projection.rows[0].access` including regionalParking, members, sectorIds, spatial, scope, seal and navigation false. Only the resident decides whether to `rock publish` the identical preview. Verify `records[0].independentAccess` including regionalParking, retained, members, navigation, seal and after. On interruption check the exact ticket and `rock receipt DELIVERY_SHA256` before any further action. Never replay an uncertain write.

Reread the lot and every dependency, then repeat inspection with a fresh UUID for scope.previous. Compare both ends of the reference in RockDB and RockDev, the original sectors, an unrelated sibling, the map and a fresh disconnected save. The reference card has no route action. Prior downloads can predate the change. A changed point, membership, ancestry or unavailable witness requires investigation.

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

### Withhold selected public AREA or SECTOR passages from current directions

Use the independent AREA inspection above. An ordinary advisory conveys its own words only. Sector navigation withholding applies to the whole sector and requires an editable sector. For a narrower decision, keep the unprotected anchor and use the AREA as the sole action target. The owner writes one rule to the published area. It leaves the pending area contribution, sector records, drafts, arrival links, geometry, access statuses and other rules intact. This decision makes no statement about permission or closure.

Choose exactly one published description per action. For the AREA's own text, check `scope.legacy` on the inspection itself. Require `cited: true` for the sealed source and `directions: false`. Use the public AREA description, including all whitespace. The pending contribution supplies no text for this operation. Human corrections, unresolved description or sources, explicit directions and unverified correction history require separate review. If the inspection lacks `scope.legacy`, check the release and refresh the inspection. Never substitute a child selector.

For a child citing the AREA original, find the intended direct SECTOR in `scope.dependencies`. Check its parent, revision and status (`UNCHANGED` or `PROTECTED_DRAFT`). It must have public `legacy` metadata, `cited: true` for the sealed source and `directions: false`. Explicit sector directions require their own review. The dependency may have a protected draft alongside a pending update. Only the published description supplies the selector. A hold, ambiguous origin, stale revision or unresolved overlay cannot be overridden. For a missing or different file citation use the historical inspection below.

Compare SHA-256 of the UTF-8 bytes of the exact public description with `legacy.descriptionSha256`. Keep all line endings and whitespace for hashing. Number paragraphs from zero using JavaScript `description.split(/\r?\n[ \t\r\n]*\n/u)` and check the array length against `legacy.paragraphs`. Include empty entries when counting. Inspect each passage including continuations. Select the complete set of ordinals to withhold, strictly increasing without duplicates. Do not select by matching names or words. One paragraph is the smallest unit. If a single paragraph mixes instructions that require different treatment, leave the scope unresolved.

For the AREA itself, use this `independentAccess` value in the single-action AMEND above. The inner `areaId` and `revision` must equal the action's recordId and revision. The plan's sectorId and the outer sectorRevision still identify the unprotected anchor. The ordinal and revisions here are illustrative.

```json
{
  "seal": "<fresh inspection seal>",
  "sectorRevision": 1,
  "withholdPassages": {
    "areaId": "<AREA action UUID>",
    "revision": 3,
    "descriptionSha256": "<scope.legacy.descriptionSha256>",
    "paragraphs": [0],
    "text": "<resident's scoped notice>",
    "replaces": null
  }
}
```

For a direct child use the following form. Its inner revision belongs to the published sector supplying the text. Never combine areaId and sectorId in one selector.

```json
{
  "seal": "<fresh inspection seal>",
  "sectorRevision": 1,
  "withholdPassages": {
    "sectorId": "<public direct child UUID>",
    "revision": 1,
    "descriptionSha256": "<published description SHA256>",
    "paragraphs": [1, 2],
    "text": "<resident's scoped notice>",
    "replaces": null
  }
}
```

Bind the assessment, finding and review as above. Check the preview for a single AREA change and the complete dependency set. The rule has kind `SITE_PRACTICE`, the sealed source UUID, evidenceIds [assessment, original] and reserved identity `rockingest:passages:v1:<area>:<target>:<revision>:<sha256>:<ordinals separated by commas>`. For the AREA itself both UUIDs equal the AREA ID. Each target has its own replacement history. The existing rule ID limit is 512 characters. Generic rule lists must preserve these decisions exactly. For a replacement, set `replaces` to the complete current rule ID and review the entire new selection against a fresh inspection. Replacement requires the same source and original, current machine correction and continuous authenticated history. Multiple conflicting rules, empty selections and implicit clearing are rejected.

Compare the preview's unchanged description and pendingPreserved flag, all other rules and the exact selected rule. Check the signed receipt, unchanged draft statuses and public description digest. For an AREA decision compare the area itself, a child inheriting its written directions, a child with its own directions, linked approaches and independent arrivals. The scoped notice appears on the AREA page. Only retained paragraphs can supply current inherited directions and extracted warnings. Check the separate closed **Guide text · Reference only** disclosure against the complete original on the AREA page. Compare phone, desktop and freshly saved disconnected views.

For a sector decision check the sector's own page. Compare the sector, inheriting children, shared parking and a sibling in the updated application and a refreshed offline save. Selected prose remains available in the sector's closed **Guide text · Reference only** disclosure. Changed text or incompatible saved selectors yield a **Guide passage conflict** and keep the affected description for reference until reviewed. A revision alone never reassigns ordinals. Older saves and clients may lack the decision or renderer. Refresh both before verifying.

### Historical child chapter

Inspect a single child with `rock preview`. Add `passageSectorId` to the independent AREA inspection. Use the pending AREA delivery original for the envelope and a fresh inspection UUID. The anchor can be the child itself.

```json
{"packets":[{"original":"<AREA original SHA256>","inspect":[{"id":"<AREA UUID>","revision":1,"accessSectorId":"<anchor UUID>","passageSectorId":"<child UUID>","inspectionId":"<fresh UUID>"}]}]}
```

Check `projection.status[0].independentAccess`. The new seal binds both `scope.origin` and `scope.passageSource`. The former authenticates the separate overlay. The latter identifies the public sector, revision, exact UTF-8 description hash, publishing revision, chapter, original, source, subject, document and delivery digests. Compare with the public record and the registered file. The `missing` flag describes the direct public citation.

* `GUIDE_DESCRIPTION` requires the exact audited machine correction, paired readings, before and after hashes and a matching owner delivery on the historical subject. A retired contribution supplies a subject link only. Its text can differ.
* `CLIMB_DELIVERY` requires a sealed active contribution that published this exact text with its own file citation.
* Stop on `scope.passageRefusal`. The inspection supplies no usable binding in that case. Resolve the specific conflict or missing evidence separately. Neither a walking comparison nor a notice attribution establishes text provenance.

For a **passage decision**, use the preceding child `withholdPassages` form with the AREA as the only action target. Add `passageSource` alongside `seal`, `sectorRevision` and `withholdPassages` in edit.value. Copy the complete inspected object unchanged. Use its sectorId, revision and descriptionSha256 inside the selector. Choose the exact ordinals, wording and replacement independently. The stored rule uses the child sourceId and [assessment, child original]. The signed packet retains the AREA original, guide and sourceId. No direct citation repair is required.

For a **separate citation repair**, inspect with the intended child as both anchor and passageSectorId. Require `missing: true`, authenticated GUIDE_DESCRIPTION provenance, only retired claims and no protected or unresolved fields. Use one correct action on the child at its current revision. Supply exactly these edit.value fields, replacing the empty object with the complete inspected binding.

```json
{"seal":"<inspection seal>","sectorRevision":2,"areaRevision":1,"passageSource":{},"repairSource":true}
```

Use the inspected AREA revision and keep the AREA original, sourceId and guide on this packet too. Check the single added file citation in `projection.rows[0].access.sources`. This operation appends a source contribution with no asserted place fields. It leaves retired contributions retired and makes no passage decision. Refresh all inspections after any change.

For either operation use a single media-free placeAccess AMEND with field `independentAccess`. Recompute the assessment, finding and review, including the entire edit value. Compare `access.scope`, `access.seal`, `access.pendingPreserved`, sources, rules and the sole projected head. Both originals must be authorized and unheld. Publish only the identical reviewed preview. Check `records[0].independentAccess` including origin, passageSource, repairSource, after and pendingPreserved. Check the receipt before any further action on interruption. Compare retained current paragraphs, the full closed reference disclosure, siblings, parking links and native approach geometry and endpoint gaps in current and freshly saved disconnected views.

### Published AREA paragraph from an archived web page

Use this form when the AREA has an active web contribution and no pending overlay. A delivery can cite several subjects and documents. The separately authorized page witnesses one exact paragraph. Keep its digest separate from the delivery document digests. This form changes only the AREA passage rule.

1. Review the current public AREA, direct child sector and the indexed page. Use the SHA256 of the authorized page JSON as `original`. Count both the public paragraph and the entry in the page’s `prose` array from zero. Use fresh IDs and actual revisions and indices in this `rock preview` inspection.

```json
{"packets":[{"original":"<page SHA256>","inspect":[{"id":"<AREA UUID>","revision":1,"accessSectorId":"<child UUID>","inspectionId":"<fresh UUID>","webPassage":{"paragraph":0,"prose":0}}]}]}
```

2. Check `projection.status[0].independentAccess`. The seal covers the full dependency set. In `scope.webPassage`, compare `paragraphSha256` and `archiveSha256` against the exact UTF-8 bytes of the published paragraph and archive prose respectively. Matching permits literal identity or the inherited `Access: ` prefix with runs of ordinary archive spaces collapsed. Spelling, punctuation and other whitespace must agree. Check `delivery.descriptionSha256`, current revision, source and subjects. The ordered `delivery.publications` covers the uninterrupted text history from first publication to the active delivery, recording each revision, assembly, delivery digest and its documents. A gap, hold, human edit, missing active head or conflicting source requires separate investigation.
3. For a decision use the single AREA `placeAccess` AMEND with field `independentAccess` above. Set `guide` to the exact inspected page URL, `sourceId` to `delivery.source` and `original` to the page digest. Include exactly `seal`, `sectorRevision`, `webPassage` and `withholdPassages` in the edit value. Copy the full inspected webPassage unchanged. Use the AREA selector with that one paragraph in `paragraphs`, the full published description digest, the current AREA revision, your own text and the exact prior rule ID or null. Recompute the finding and review.
4. Preview and check the sole changed head, retained text, existing rules and source binding. Only publish the identical reviewed packet. Verify `records[0].independentAccess` including `webPassage`, `selector`, `after` and `seal`. Here `pendingPreserved` is false because no pending update existed. Check the original receipt on interruption. Never replay an uncertain write. Compare current directions and the full reference disclosure on the AREA page, child restrictions and linked walks online and in a new disconnected save.

For release, install the matched reader, importer and protocols together. Apply `guide-web-passage-authority.patch` to the staged private authority with the archive verifier and child passage support already present. Install `area_passage.py` as `ops/area_passage.py`. Preserve the site importer changes and other grants, refresh both importer copies and reseal proof. Run `guide-web-passage-check.py` from staged authority QA and the signed owner cartography fixtures before activation.

### Shared parking status and source proof

For one inherited PARKING with a fixed source point and 2–32 active linked sectors in one AREA, use the independent inspection above. Read the parking, every link and the parent with `rock record`. Compare the sole public source and subject, original document digest, delivery, membership and every dependency revision. A source may lack a guide label when the active sealed delivery identifies its original. Use the authorized edition title or file for that original. An inspection marked `origin.sharedOnly` requires this explicit form even for a text change.

Use one `placeAccess` AMEND, one `correct` action on the existing parking ID and revision and one `independentAccess` edit. No staged files. Select one linked sector as plan.sectorId with the packet's fresh request and scope. List every other sector explicitly in plan.context in the same order as the remaining members. Each needs two fresh independent UUIDs. The two-member shape is shown here. Replace every placeholder and revision with reviewed values.

```json
{"parkingScopes":[{"sectorId":"<second sector UUID>","request":"<new request UUID>","scope":"<new scope UUID>"}]}
```

Supply this edit.value. The first member is the anchor. Review all links even when changing only a name. The owner preserves their stored order.

```json
{"seal":"<independentAccess seal>","sectorRevision":1,"subjectId":"<parking source subject UUID>","members":[{"id":"<anchor UUID>","revision":1},{"id":"<second sector UUID>","revision":1}],"name":"<complete name>","description":"<complete description>","status":"<reviewed status>"}
```

Choose OPEN, UNKNOWN, WITHHELD or CLOSED independently of the point. An open facility does not create an approach. Bind the evidence with assessment, job and comparison, hash the full value into the finding and hash the full plan including context into review. Use the current importer. Preview and check `projection.rows[0].access` including members, sectorIds, spatial, name, description, scope and seal. Original point, precision, uncertainty and evidence stay intact. The status adds a separate resident marker, original digest, assessment and access tag. All prior decisions remain in revision history.

After an authorized publication check `records[].independentAccess` for members, status, sourceId, subjectId, assessment, seal and after digest. Reread the same parking and sector IDs and check each current and refreshed saved journey. UNKNOWN, WITHHELD and CLOSED are reference-only. Old downloads can predate the change. Use receipt and ticket lookup after any interruption. Never repeat an uncertain write. Refresh inspection if any revision or protection changes. Missing active source proof, separate geometry ownership, holds, unresolved history, draft members or a cross-area change require separate investigation. This operation cannot adopt, clone, split, move or relink a parking.

## Inspect description and information history

Send one `rock preview` packet without assets or edits. Use a fresh inspection UUID for each read. An authorized original opens this read of a public target. It does not establish that the target came from that original.

```json
{"packets":[{"original":"<authorized SHA256>","inspect":[{"id":"<public place UUID>","revision":7,"accessHistory":true,"inspectionId":"<fresh UUID>"}]}]}
```

Check `projection.readOnly`, the target, revision and inspection ID in `projection.status[0]`, then read its `accessHistory`. A stale or inactive target requires a fresh public lookup. The history covers up to 512 revisions and returns the last 32 field transitions across both fields. Check `chain`, `headMatches`, `truncated`, `restrictions`, `reviewPending` and each field's `confirmed` flag. Missing, discontinuous, unanchored, truncated or mismatched history leaves uncertainty. A retained migration snapshot can anchor the first revision above 1.

Read `fields.description` and `fields.information` separately. Each event distinguishes a published change from a correction change or removal. Compare `matchesCurrent` and `matchesCurrentCorrection` against today's independent values. A null correction comparison means one or both values are absent. Two absent published values compare equal. `matchesCorrection` compares the two current values. `guardMachineHistory` reports only the installed access history predicate. Null means no matching guard rows. Even true confers no permission and cannot clear confirmations, drafts, holds or review.

* `SIGNED_PLACE_ACCESS` identifies an owner-authenticated single-target service receipt with matching grant, manifest, action, field and resulting state. The check compares the entire information field with the prior state and signed edit. For a navigation decision, `navigation` reports the verified typed status without the text. A later edit can change the current value.
* `OTHER_SERVICE` with `actorClass: GUIDE_ACCESS_NOTE` and `legacyReceipt: true` confirms the exact legacy source text, plan reference and before/after hashes. That receipt alone supplies no signed authority.
* `HUMAN`, `BACKFILL` and `UNPROVEN` distinguish a user transition, retained migration origin and insufficient proof. Missing receipts, unsupported operations, multi-target postimages, proof inputs over 512 KiB per event or differing canonical encodings can leave a service event unproven.

This inspection never authorizes or retries an edit. A separate signed navigation decision can coexist with a protected description. Withholding keeps legacy directions and unlabelled continuations inside the closed reference disclosure. Separately labelled description, history and hazards can remain visible. Refresh the saved guide before comparing it with a newer publication.
