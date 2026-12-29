# Signed Rockingest delivery review

Only the authenticated reader decides whether to accept a pending source claim. Use read-only status first (see guide-hierarchy.md), then request evidence for the specific authorized original. This is separate from changing data, hierarchy work and marked-public review.

## Inspect without granting anything

Send this form to rock preview, one packet, up to 32 distinct public identities in a single sector. Refresh revisions first. Previews are immutable and may be cached.

```json
{"packets":[{"original":"<original file SHA256>","sectorId":"<sector UUID>","inspectReview":[{"id":"<target UUID>","revision":7}]}]}
```

Read projection.targets. Each eligible target returns the authority binding value, sourceId, guide, delivery origin revision, path of current [id,revision] pairs, claimIds, assessmentIds, evidenceSha256, corrected field names and fields with current, delivered and projected accepted values. A changed flag compares the delivery to the resolved result. Check the original and the claim evidence. Treat eligibility only as technical permission. Ineligible entries give a reason. Keep protected or unclear requests pending.

## Review a specific source contribution

Use a fresh rockingest.guide-revision.v1 packet, importer equal to SHA256 of /library/guide-revision.mjs. Use one packet only. Use fresh scope and request UUIDs, the verified original SHA256, sourceId and guide from the evidence. Keep operation AMEND with plan subject editorialReview. The independent verifier and Platform must both sign the dedicated rockingest.delivery-review.accept.v1 permission.

* plan is {job,comparison,subject:"editorialReview",sectorId,actions}. Use SHA256 values for job and comparison. review is SHA256 of canonical plan.
* Each action is {recordId,revision,decision:"accept",finding} using the before revision. Each corresponding edit is {field:"acceptReview",assessment,value,finding}. Use the reader assessment SHA256 and the exact returned value object {id,delivery,requestId,payloadSha256,head,before,after,ancestry}. The delivery and requestId inside value identify the original delivery and assembly. head pins the current delivery payload. finding is SHA256 of canonical [assessment,value]. Use compact UTF-8 JSON with sorted object keys for all canonical hashes.
* Supply exactly the IDs to accept. Do not mix edits, sources or sector grants. Unpublished ancestors block acceptance. A published parent's separate pending overlay or draft stays untouched. The owner checks all affected identities under lock and rolls back an unexpected dependent write. This version supports sector ancestry, a verified single-original rules-v6 complete-only delivery with system approvals and an intact audit trail. It never authorizes a human hold, draft, completion hold, conflicting correction, marked-public claim, ambiguous origin, withdrawal, change of placement or media replacement.

Use rock preview with {"packets":[packet]}. Compare projection.rows with the evidence including before, after and revision. If appropriate, use rock publish with identical input. A successful response contains delivery, finished and records with decision and committed revision. The owner retains the original, immutable field-level review receipt, service actor, grant, manifest and change event. On uncertainty, use rock receipt with the exact delivery digest and refresh the owner record. Never replay a possibly committed decision. A changed revision, origin, parent or authority requires fresh evidence.
