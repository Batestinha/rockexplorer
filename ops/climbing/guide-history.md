# Historical routes

A historical route keeps its public UUID, development stage, grade, media, sources, parent, past log entries and all previous revisions. The amendment adds a separate owner decision. It does not merge a successor, withdraw a claim, move the route or alter an editor correction.

Read the target, sector and direct parent with `rock record`. Use the exact active source reference including subjectId on each target. Review the authorized original and preserve the assessment privately. Use `rock preview` with `{"packets":[{"original":"<authorized SHA256>","inspect":[{"id":"<UUID>","revision":1}]}]}` for current status, including routeHistory.

## Signed amendment

Submit one packet in `{"packets":[packet]}` to `rock preview`. Use contract `rockingest.guide-revision.v1`, operation `AMEND`, fresh UUIDs request and scope, and importer equal to SHA256 of /library/guide-revision.mjs. Include original (authorized SHA256), guide and sourceId. The plan contains job and comparison (SHA256), sectorId, subject `routeHistory` and ordered actions. Use one sector, one original and one guide per transaction.

Each action is `{recordId,revision,decision:"correct",finding}`. Its matching entry in edits is `{field:"routeHistory",assessment,finding,value}`. Use the SHA256 of the retained assessment, finding equal to SHA256 of canonical JSON [assessment,value], and review equal to SHA256 of canonical JSON of plan. Canonical JSON uses sorted keys and compact UTF-8. Supply the following value with the actual current revisions.

```json
{
  "status": "DESTROYED",
  "reason": "<reviewed public explanation>",
  "subjectId": "<source subject from this route>",
  "sectorRevision": 1,
  "parent": {"id":"<direct sector or cliff UUID>","revision":1}
}
```

Choose DESTROYED or HISTORICAL explicitly. The trimmed public reason is 1–1200 characters. Never put private notes in it. The owner rejects stale, archived, held, pending, human-created, already historical or unbound routes. Any stage override requires a complete audit proving the owner guide-stage operation. Linked pitches require separate lifecycle review and are outside this first contract.

Check projection.rows[].routeHistory and the entire write set. Publish the exact same body with `rock publish` only after review. Keep the receipt. Resolve uncertain outcomes through `rock jobs` and `rock receipt` before taking further action. Re-read the new revision and inspect its routeHistory. Check the Historical routes section on the parent and open the retained detail. Active lists, counts, directions and new logging exclude historical routes. Past entries remain readable and identical committed creates replay. Refresh saved areas for the latest owner snapshot.
