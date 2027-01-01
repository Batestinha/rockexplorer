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

## Inspecting a published parent with a separate draft

For a fresh read, add a new UUID in `inspectionId` beside `inspectReview`. This is optional and preview-only. A repeated unchanged input may return an old failure even after a software update. Never change a publication request to retry an uncertain outcome.

Each eligible target lists `ancestors` with IDs, revisions and status, and `changedFields` including owner-computed differences. A PROTECTED_DRAFT or PENDING_OVERLAY on an already published ancestor is read-only context. Its draft values are withheld. An ancestor hold, missing publication, pending completion or unresolved placement blocks the decision. Inspection never selects a parent for approval. Supply only the reviewed target IDs. Approval accepts the entire displayed contribution for each selected identity, including the displayed status and attribution changes. Inspect related records independently even if their source page matches.

A boulder overlay may replace one earlier sealed machine submission with identical source fields and evidence. In this case `predecessor` identifies that delivery. The earlier overlay must have an unbroken machine audit to a clean boundary. A source-backed development stage can replace a computed fallback on an otherwise withdrawn boulder. Protected corrections, media, parent and visibility cannot change. Refresh the inspection whenever any target or ancestor revision changes. The ancestry digest is opaque and must be copied from this inspection.

The owner checks the exact target set and compares every unselected ancestor's stored state before and after the write under the same lock. Unexpected changes roll back the transaction. Each committed review returns the accepted request identifier and before/after hashes for comparison with the inspected value. Re-read the records and verify the protected ancestor revision and draft status separately.

## Independent readback after a child decision

Read the selected record, parent and protected ancestors again with rock record. Use their current revisions in a new status preview. Put history at the top level, outside the packet.

```json
{"history":true,"packets":[{"original":"<original file SHA256>","inspect":[{"id":"<parent UUID>","revision":7}]}]}
```

DELIVERY_REVIEW means a delivery is pending. Only a fresh inspectReview checks whether it can be accepted. Use a new inspectionId UUID alongside inspectReview. Compare the signed receipt and recentEvents on the relevant heads. A later service edit or provider sync can advance a parent independently. The last 16 events show adjacent deltas. A null delta means the preceding revision was unavailable.

When a matching delivery and ancestry can be verified, inspectReview now reports audit.status for the delivery history (up to 128 revisions). INTACT covers this check alone. INTERVENING gives the first blocking revision, a redacted actor category and delta flags against its immediate predecessor. A provider-only change can still fail if its receipt or state does not match. A later refresh cannot cancel an earlier failure. INCOMPLETE indicates missing history in the interval. An absent audit means no scoped diagnosis was established. Refusals give no approval value. Leave unresolved overlays and protected drafts pending.

## Declining one machine overlay while keeping the published record

Send a fresh `inspectReview` for **one** current public record. The top-level target's `eligible` applies only to acceptance. A separate `target.decline.eligible` can be true even when approval remains blocked by a later media change. Neither result decides what to do. A missing or refused decline binding conveys no permission.

Compare `decline.proposal` with `decline.current`, the cited original, delivery and any predecessor. Review the audit, source, claim IDs, assessment IDs and `scope.members`. The latter lists other public records with revisions and protection status, withholding draft contents. The owner binds full stored states of sector family, ancestors and dependent readers, aliases, dependency links, acceptance history and delivery heads and history. The inspection is bounded to 128 revisions, 2,048 scoped records and 32,768 historical deliveries. A changed binding requires a fresh inspection.

If you decide to decline, use the same signed AMEND envelope and canonical hashes described above with exactly one action and edit. Use fresh distinct request and scope UUIDs and the sourceId and guide under `decline`. Set `decision` to `decline` and `field` to `declineReview`. Copy the **whole** `decline.value` unchanged. The finding is SHA256 of canonical `[assessment,value]`. Use only `{"packets":[packet]}`, without staged inputs. The independent verifier and Platform must authorize `rockingest.delivery-review.decline.v1`.

Compare `projection.rows[0].declined` and `dependencies` with the inspected value and scope. Only the exact pending update is removed and the holder revision increments once. Its active contributions, corrections, media, presentation, protected relatives, drawings and source ledger must remain unchanged. No source withdrawal, reinstatement, trace update, acceptance receipt or future replacement authority follows. The owner retains the original event, sealed proposal, signed disposition and change in immutable history.

If proceeding, publish exactly the previewed input once. Reconcile any interruption with `rock receipt` on the original delivery digest. Never replay it. Check `records[0].declined` for the bound request, assessment, hashes and permission, plus `dependencies` for the unchanged seal. Read the record, affected relatives, media and trace status independently. A later change or missing dependency proof can leave a committed decision awaiting reconciliation. Do not infer completion from an incremented revision alone.
