# Signed place access amendments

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
