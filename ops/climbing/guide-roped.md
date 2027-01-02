# Guide problem, route and pitch publication

Use the current /library/guide-index.mjs and /library/guide-revision.mjs with the resident tools. Read the owner record and its revision first. All source interpretation, including which grades are confirmed, belongs to the authenticated reader.

## rock create

Keep the existing reviewed guide index v1 envelope and atlas-listings-v2 reader. The draft's recordsSha256 covers canonical records. For PROBLEM, ROUTE and PITCH listings, draft.climbs[i].grade may be null with matching contribution.fields.grade null. Otherwise the tuple [system,value] matches {system,value} exactly. Only the owner normalizes it. An unresolved conversion retains the source and has no canonical grade. For tentative, mixed, ambiguous or incomplete notation that must never be normalized, use null plus the exact reading below. Keep all existing source, evidence, placement, label and processing fields.

For PROBLEM a null grade requires at least one source reading. Use information with schemaVersion 1 and gradeReadings. Keep verbatim notation and any distinguishing start or attribution in each text. Give separate readings unique stable ids. Use kind TABLE, SCHEMATIC, HIGHLIGHT or PHOTO_CAPTION, the listing sourceId and evidenceIds equal to [listing evidence hash]. Optional sourceDate identifies the source date. The owner never normalizes these texts. Use a non-null grade tuple and matching fields.grade only when intending owner normalization, including for Roman numerals. Readings may accompany that grade.

### Grade conditions and discipline on ROUTE and PITCH

On CREATE put the optional arrays below in contribution.fields.information beside schemaVersion 1. On a guide-index AMEND use the same arrays directly in ropedFacts.value. For a sealed legacy ROUTE first obtain the exact legacy binding as described under Legacy route grade and mark decisions. Include that binding in value. Keep the original contribution grade unchanged when adding conditions. Read gradeConversion.source on the current record and check the preview. The subject of a sealed source can differ from the route UUID.

Each supplied array contains one complete decision. Omission leaves it alone. Use the actual sourceId and [listing evidence digest] on CREATE or [fresh assessment digest] on AMEND. Text is a public source statement. Keep the original gradeReadings and classifications as separate source statements. No text selects a discipline, grade or condition.

```js
disciplines = [{id, text, sourceId, evidenceIds, kind:"DWS"}]
gradeApplications = [{
  id, text, sourceId, evidenceIds,
  baseline: {system, value}, unconditional:null,
  options: [
    {condition: firstConditionOrVariant, grade:"BASELINE"},
    {condition: secondConditionOrVariant, grade:{system:"French", value:exactValue}}
  ]
}]
```

* Use DWS or ROPED only for a documented decision. A DWS identity excludes the route from roped protection counts and filters. It does not erase any gear or protection observations. Omit disciplines if unresolved. Plain classification text is visible with its original wording.
* Copy baseline exactly from the source grade in the contribution, including null for a missing grade. An option can reference a non-null baseline or state one exact French value from FRENCH_ROUTE_GRADES in the owner route-grades.ts. Use gradeReadings for raw notation. A new baseline requires a matching decision in the same edit when one is already present.
* Explicit unconditional null withholds a general grade, even with no options. No default, pitch aggregate or consensus becomes a general grade. Original notation, previous revisions and independent votes remain. To explicitly allow the usual baseline and rating resolution use unconditional "BASELINE", a non-null baseline and no BASELINE option. Give any exceptions as exact options. Options are in reader order. A filter matches if one option or an unconditional grade meets both bounds. Grade sorting does not choose an option.
* For a web legacy amendment append a witness with key gradeApplications and then one with key disciplines for each supplied decision, after any variant, printed mark and reading witnesses. Use the exact authorized locator and digest as below. File decisions use the verified original without web witnesses.
* Compare previousApplications, gradeApplications, previousDisciplines, disciplines, originalGrade, gradeReadings, baseline, displayed, rating and status in preview rows[].ropedFacts and the confirmed receipt. Never submit again after an uncertain result. Verify the source, revision and parent with rock record. Use rock browser with a list search followed by a unique result and inspect export at 412 and 1440 widths. Compare the first visible heading, routeFacts, detail.difficulty and offline.item.difficulty, the parent mix and disconnected detail. Read /library/TOOLS.md for permitted views and limits.

### Physical ownership and recorded ascents

For a reviewed mixed formation, use one CLIFF with ROUTE and PROBLEM children. A BOULDER owns problems only. Choose the actual discipline of each listing independently. An ascent account alone does not establish a discipline, an exclusive method, a first ascent, fixed gear or present conditions. Do not duplicate or retype an existing formation through CREATE.

* Under an existing sector, include current REGION, AREA and SECTOR rows with id, kind, name, parent and rev in draft.places. For a new formation add a CLIFF row with id, name, parent set to the sector, book, sha256 of the authenticated original, and members containing the child evidence hashes in draft order. Its evidence is SHA256 of compact JSON of members. Put that digest alone in its contribution.claimIds. Include the formation and its new listings together in records. For new regional branches follow /library/guide-tree.md.
* Use the same sourceId and book, each record's own UUID as sources[0].subjectId and a separate listing evidence digest per claim. On each child set draft rock, fields.parentId and fields.climb.rockId to the formation UUID, ownership to ROCK and keep the exact sector, area, region and printed label. A single ROUTE suffices. Omit climb.locationHint if unsupported. Keep all five processing elements PENDING, with empty drawings and omissions.
* Put the sourced ascent account in fields.description. If the source explicitly states a type such as top rope only, add a TYPE row with the reviewed wording. Omit that row for a reported ascent alone. STYLE can record an explicit style. Keep each claim distinct from the present protection model. For example, the following ROUTE fields fragment uses placeholders for reviewer inputs. Remove classifications if no such claim is supported. Set draft grade null too.

```json
{
  "description": "<reviewed account>",
  "grade": null,
  "information": {
    "schemaVersion": 1,
    "gradeReadings": [{"id":"table","kind":"TABLE","text":"<exact reading>","sourceId":"<source UUID>","evidenceIds":["<listing digest>"]}],
    "classifications": [{"id":"type","kind":"TYPE","text":"<explicit type>","sourceId":"<source UUID>","evidenceIds":["<listing digest>"]}]
  },
  "roped": {
    "schemaVersion":1,"protectionStyle":"UNKNOWN","lengthMetres":null,"boltCount":null,
    "gearNotes":"","firstAscent":"","obligatoryGrade":null,"aidGrade":null,
    "seriousness":null,"equipmentObservations":[]
  }
}
```

Submit the complete canonical packet with `rock create '{"draft":...,"records":[...]}'`. This is a publishing operation with a signed rehearsal. Track the exact ticket and receipt per /library/TOOLS.md. Reconcile any uncertain outcome before further action. A warm public index can lag ordinary service writes by up to two minutes. Check the owner receipt first, then refresh the view and compare revisions before interpreting an older snapshot. Independently compare the owner records, public detail and exported items by UUID, parent, discipline, description, information, printed label, grade and protection. Check the original and evidence against the journal. UNKNOWN and a null count leave the existence and condition of protection unresolved.

### Optional listing fields

The information fields below apply to PROBLEM, ROUTE and PITCH. Only ROUTE and PITCH accept roped. Only ROUTE accepts route.

* information is {schemaVersion:1,gradeReadings?,classifications?,history?,equipment?}. Each entry has a stable id, kind, text, sourceId matching the guide source, evidenceIds containing exactly the listing evidence hash, and optional sourceDate. Use TABLE, SCHEMATIC, HIGHLIGHT or PHOTO_CAPTION for a verbatim grade reading, STYLE or TYPE for each distinct source classification. State alternatives separately. A classification does not set protection. TYPE Multipitch can convey a stated multipitch classification without a known count.
* Use history only for an identified event with kind FIRST_ASCENT, OPENED, EQUIPPED, FIRST_FREE_ASCENT, REBOLTED or DEVELOPMENT. Optional people and dateText retain attribution and date wording. Equipment observations use text without kind. On roped records only, add supported component (BOLTS, BELAY, ANCHOR or OTHER), condition (GOOD, WORN, CORRODED, MISSING, UNSAFE or UNKNOWN) or material when evidenced. Omit equipment for silence. Both arrays require the same id, text, sourceId and evidenceIds as above. Distinguish sourceDate from an actual observation timestamp observedAt.
* roped is a full {schemaVersion:1,protectionStyle,lengthMetres,boltCount,gearNotes,firstAscent,obligatoryGrade,aidGrade,seriousness,equipmentObservations,quickdrawCount?,ropeLengthMetres?}. Styles are SPORT, TRAD, MIXED or UNKNOWN. Unknown measurements and counts are null. Zero bolts is a statement. Use strings for gearNotes and firstAscent, nullable strings for aidGrade and seriousness, {system,value} or null for obligatoryGrade, and an array of {observedAt,note} for equipmentObservations.
* For a new ROUTE, optional route is {schemaVersion:1,pitchIds,pitchSequenceComplete,statedPitchCount,variantOfId:null,belays:[],startDirections:"",startSegmentIds:[],descents:[]}. Use an ordered, unique UUID list, boolean completeness and an integer count or null. Use false for an incomplete sequence. All listed pitches must be created in that same transaction.
* Each PITCH has its own new identity, source key and listing, including routeId and routeRevision in the draft climb. Keep the route's physical parent, rock and sector ancestry. Set fields.climb.routeId to that route UUID. Use a distinct printed label per pitch on that route. For a route in this CREATE use routeRevision 0 and include every pitch in route.pitchIds. For an existing route, include it in places as {id,kind:"ROUTE",rev,parent,name}, use its current revision in routeRevision, and cite the same guide and sourceId. This only creates pitches. Confirm the receipt before separately amending the route sequence. Check existing labels and identities before creating anything. A pitch group must fit one projection of at most 4800 records.

## rock preview and rock publish

Use the normal signed guide-revision v1 AMEND, subject climbing, one action per target. Refresh importer from the bytes of /library/guide-revision.mjs. Use {field:"ropedFacts",value,assessment,finding} with finding equal to SHA256 of canonical [assessment,value]. Use a fresh request and scope and recompute plan review. The site snapshot must include the UUIDs in sequence.pitches. No citation substitution is accepted for these edits.

value contains one or more of gradeApplications, disciplines, grade (null or {system,value}), roped (full object), gradeReadings, classifications, sequence. classifications replaces that source array. gradeReadings merges by stable id as below. Bind each entry's evidenceIds to [assessment]. Use correct when replacing existing facts. sequence is {pitches:[{id,revision},...],pitchSequenceComplete,statedPitchCount} on a ROUTE. Each referenced pitch must already belong to this route and source. Order is the array order. An AMEND packet can revise the route and existing pitches atomically using their before revisions. Omitted properties stay intact. One packet is one transaction.

This release amends a single current guide_index contribution on a public, active, same-sector route or pitch. It increments both revisions and retains evidence, prior change history and rating authority. Human-created, confirmed, held, pending, multi-source and conflicting corrected fields require separate review. Check the preview and revisions before publishing. On uncertainty, use rock receipt with the exact delivery digest and read current records. Never resubmit an unconfirmed outcome.

## Linked route entries

Read both identities and their source subjects, current parent and ancestor revisions first. Choose the same physical face explicitly. A shared SECTOR may retain unresolved physical placement. A shared CLIFF must already own both routes or be in the same CREATE. For separate formation decisions see /library/guide-hierarchy.md. Never recreate an existing route to link it.

Use the following variant object in either operation. Amend pitch membership separately. The three digests for the registered original, the listing or amendment assessment, and the same-face assessment must be distinct. Bind both identities and marks, the original locators, the relationship, the status decision and any placement uncertainty in the retained assessments.

```json
{
  "base":{"id":"<base UUID>","revision":1,"subjectId":"<base source subject UUID>"},
  "parent":{"id":"<common parent UUID>","revision":1},
  "subjectId":"<alternate source subject UUID>",
  "sourceId":"<shared guide source UUID>",
  "original":"<original SHA256>",
  "capture":"<exact registered HTTPS capture URL>",
  "faceEvidence":"<same-face assessment SHA256>",
  "status":"PROJECT"
}
```

Use PROJECT, ESTABLISHED or UNKNOWN explicitly. PROJECT requires grade null and verbatim gradeReadings. No completion, establishment, grade or location follows from the link. Existing activity and community rating authority remain independent. For a file use capture null. Existing file claims need the original digest in claimIds. An unproven older file binding needs separate investigation. Keep a single active source claim on each route and distinct subjects. The base must be an active ordinary route. Chains, self-links, duplicate marks, protected identities and stale dependencies fail.

* **New alternate** — use atlas-listings-v2. Set draft.climbs[i].variant, the alternate’s own label and listing evidence, and subjectId equal to the new route UUID. Set contribution.claimIds to [listing evidence, original]. Set fields.route.variantOfId to the base UUID in the route structure above and add fields.route.variantStatus equal to status. For an existing base include {id,kind:"ROUTE",name,parent,rev} in places. For a base or parent created in this request set its variant reference revision to 0. For a new file base set bindOriginal true on its draft climb and include original second in its claimIds for future links. Keep the whole graph together within 4800 records and 128 links. Check changes in rock receipt, including variant.base, parent, status, printedLabel, grade and gradeReadings.
* **Both already exist** — use one correct ropedFacts AMEND at the alternate’s current revision. Supply value with variant, previousBase (current linked UUID or null), grade and gradeReadings as above. Supply printedLabel only to fill an absent mark. For a legacy target retain the exact legacy inspection seal below. On a legacy web target put the witness with key "variant" first, then the mark if supplied, then the readings. Preview with one packet and no media. Check previousBase, variantOfId, variantStatus, parentId, printedLabel, readings, baseline and displayed grade before publishing the identical packet. Reinspect on any stale result or if the public sibling set exceeds the preview bound of 256.

After a confirmed receipt compare both directions in Explorer and the saved pack. Each heading uses its own mark. Verify the linked UUIDs, verbatim readings, displayed grade and activity independently.

## Linked source alternatives

When there is no single normalized protection style, keep roped.protectionStyle UNKNOWN. To state alternatives, supply separate classifications for the route and independently for each affected pitch. Use at least two distinct STYLE rows with distinct stable ids and verbatim text. Give all STYLE rows on that record the same sourceId, sourceDate (if present) and nonempty ordered evidenceIds. On create, supply these under contribution.fields.information.classifications with schemaVersion 1 on information and [listing evidence hash] on each row. On AMEND supply value.classifications with [assessment] per row. Explorer presents those co-cited STYLE rows as alternatives, preserving order and wording. Use TYPE for other classifications. A known protection style takes precedence. MIXED denotes a single mixed line. Measured counts remain independent. Explorer never parses the wording to set a protection enum or copies route options onto a pitch.

## Source grade observations on PROBLEM, ROUTE and PITCH

Use TABLE for a printed table, SCHEMATIC for a line drawing or diagram and PHOTO_CAPTION for a photo caption. Each gradeReadings row has {id,kind,text,sourceId,evidenceIds,sourceDate?}. Keep the exact expression and any distinguishing start, attribution or locator in text. Keep the original page, mark and source evidence for each observation in the reviewed assessment. sourceDate is optional. Give distinct observations separate stable ids even when they disagree or share a kind. The kind and text do not set a canonical grade.

On ropedFacts and boulderGrades supply 1 to 64 rows when amending readings. Only explicitly repeated ids from this source are superseded in the new revision. Omitted rows keep their evidence and order ahead of incoming rows. The merged limit is 64. Use value.grade alongside the readings to set the source baseline with {system,value} or clear it with null. Omit grade to leave the baseline intact. Verify the preview and read back information.gradeReadings, ratings.grade.baseline and grade independently. A community rating may still be displayed.

## Problem grade amendments

Use rock preview then rock publish with the same signed guide-revision v1 AMEND, subject climbing, decision correct, before revision, importer, review and finding rules above. Use field boulderGrades in place of ropedFacts. Supply value.gradeReadings with 1 to 64 rows as above, binding sourceId to the packet's authenticated guide and evidenceIds to [assessment] on every supplied row. The finding covers [assessment,value]. Rows with the same id replace the prior reading in the new revision. Unmentioned rows and their evidence stay first, followed by supplied rows in order. The total limit is 64. Use distinct ids for variants. This does not authorize attaching a different original or guide.

Set value.grade to null to clear the source baseline, supply {system,value} to set and normalize it, or omit grade to keep it. A community rating retains precedence. Check the baseline and displayed grade separately. For this form use a public active PROBLEM under the named sector or its physical parent with one matching active guide_index contribution. For a sealed RockSuite claim use the following inspection first. Human records, confirmations, protected grade, information or source corrections, pending changes and holds remain protected. Other corrections, photos, identities and existing rating authority are preserved. Refresh the importer and preview again after an operator release. Never retry an uncertain publish without checking its receipt.

## Legacy problem grades

For a public PROBLEM from a single RockSuite file delivery, first use `rock preview -` with the authorized original digest, the current public record revision and its source UUID. Use a fresh inspection UUID for each target. Supply 1–32 targets from one source.

```json
{"packets":[{"original":"<file sha256>","inspect":[{"id":"<problem uuid>","revision":1,"gradeSourceId":"<source uuid>","inspectionId":"<fresh uuid>"}]}],"staged":[]}
```

Check projection.readOnly, each targets entry's id, revision, inspectionId and eligible flag. A negative result carries a reason. A positive result returns legacy with subjectId, document, delivery, claimRevision and ancestry. These bind the current file subject, document UUID, sealed UPSERT digest, contribution revision and ordered ancestor revision digest. An empty guideIndexEvidence list alone proves nothing.

For a decision use one dedicated signed AMEND packet, subject climbing, decision correct, containing only boulderGrades edits for that source and sector. Use the same original, sourceId, exact guide and current importer. Copy the full returned legacy object unchanged into each corresponding value. For example, the following value records a reading and retains the current baseline.

```json
{"legacy":{"subjectId":"<uuid>","document":"<uuid>","delivery":"<sha256>","claimRevision":1,"ancestry":"<sha256>"},"gradeReadings":[{"id":"<stable reading id>","kind":"TABLE","text":"<exact observation>","sourceId":"<source uuid>","evidenceIds":["<assessment sha256>"]}]}
```

Use a fresh assessment digest of the independently reviewed source evidence for each target, including locator and identity comparison. The normal finding covers the complete [assessment,value] including legacy. Omit grade to keep the current baseline, use null to clear it or supply {system,value} for owner normalization. No reading text is converted. Retaining the baseline preserves any earlier normalization. Check rows[].boulderGrades in preview including previousReadings, gradeReadings, previousBaseline, baseline, displayed and legacy.

The owner checks the same sealed source and active claim under lock. A prior signed grade amendment on that delivery may be extended after fresh inspection. Other changed claims, stale ancestry, holds, drafts, protected corrections or uncertain evidence block the transaction. Record and contribution revisions advance. Original deliveries remain immutable. A future producer change must advance beyond the current contribution revision. Review the projected facts before publication. Use rock receipt on uncertainty and refresh inspection after any revision change.

## Legacy route grade and mark decisions

Use a dedicated inspection as above with 1–32 active ROUTE identities from one source. Use the actual sourceId from each current owner citation. For web evidence the original is the SHA256 of the authorized archived page JSON. For a file it must equal the sealed primary document SHA256. Use a fresh inspectionId for each route. Do not mix problems and routes.

Read the eligible flag and reason. Copy each returned legacy object unchanged. It binds the source subject, claim revision, current sealed delivery, primary document, all delivery documents, current ancestry and reviewed original. On web captures it includes the exact registered capture URL. The delivery documents and the independent capture are separate evidence. A publisher root or a name alone does not establish a match. Review the exact archived entry, source subject and stable route ID before making a decision.

Use one AMEND packet with subject climbing, decision correct and field ropedFacts per action. Use guide from the matching source, or its title when guide is null. Keep sourceId, sectorId and all target revisions exact. The envelope is {"packets":[packet],"staged":[]}. Use fresh request and scope UUIDs, the mounted importer SHA256, and the usual job and comparison digests. The following is structural notation.

```js
value = {legacy, printedLabel, gradeReadings, witnesses}
reading = {id, kind, text, sourceId, evidenceIds:[assessment]}
edit = {field:"ropedFacts", assessment, value, finding:hash([assessment,value])}
action = {recordId, revision, decision:"correct", finding:edit.finding}
plan = {job, comparison, subject:"climbing", sectorId, actions}
review = hash(plan)
```

- Supply printedLabel only to fill an absent mark. A mark-only decision omits grade and gradeReadings. A reading-only decision omits printedLabel. A digital ordinal is never a mark witness.
- Provide separate stable reading ids for separate observations. Use TABLE, PHOTO_CAPTION, SCHEMATIC or HIGHLIGHT as explicitly reviewed. Preserve the exact expression and include any desired public attribution in text. The current viewer renders each reading's text and has no separate HIGHLIGHT badge. Omitted readings remain intact.
- Omit grade to keep the current baseline. Only with readings, set grade to null or an explicit owner grade object {system,value} to clear or normalize the source baseline. Votes retain authority. Protection, route structure, digital numbering, photos and other corrections stay unchanged.
- For web evidence include one witness per supplied mark, reading and decision. Put the variant witness first if linking a variant, then the mark when present, then each reading in array order, then gradeApplications and disciplines when present. For a file omit witnesses. Each web witness has {key,path,sha256}. Use key "printedLabel", "reading:"+reading.id, "gradeApplications" or "disciplines". Path is an array of literal keys and zero-based indexes into the archived JSON. Examples include ["tables",t,"pages",p,r,c], ["prose",i] and ["galleries",g,n,"description"]. Supply the SHA256 of the full selected string's exact UTF-8 bytes without JSON quoting, trimming or added newline. The signer rechecks the authorized page, index, locator and digest. Supply one fresh independent assessment digest per target, binding identity and each interpretation.
- For observations on another page use a separate reviewed packet after fresh inspection. Keep separate ids to preserve both readings. Never resubmit an uncertain publication.

Run rock preview first. Check each projected ropedFacts for previousLabel, printedLabel, witnesses, previousReadings, gradeReadings, previousBaseline, baseline, displayed and status. Recheck ancestry and source evidence on any stale result. Only after independent review use rock publish with the identical body. Inspect rock receipt DELIVERY_SHA256, rock record for the exact route and its parent, and both Explorer widths. Compare the digital legend separately.
