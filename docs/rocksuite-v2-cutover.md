# Coordinated RockSuite v2 activation

This is a coordinated release, not an instruction to deploy individual commits
independently. The source changes and test results do not establish live activation.
The accepted behavior is in [rocksuite-v2.md](rocksuite-v2.md).

## Before activation

1. Qualify one clean RockExplorer commit, build its package once, and record its
   commit, tree, SHA-256 and npm integrity in every consumer's release manifest.
   The RockDev API, web, contracts and drawing export worker; RockDB API, web and
   contracts; and Rockingest assembler must use those exact bytes. Run
   `node scripts/check-rocksuite-contract.mjs OWNER ROCKDEV ROCKDB ROCKINGEST`.
2. Run owner and consumer typechecks and tests, isolated empty-database and
   upgrade migrations, native rendering verification, browser parity, and smoke
   tests of the rebuilt images. Use the shared guarded builder and record the
   image digests and release receipts. Preserve current rollback receipts.
3. Pause source delivery and human mutations through the existing coordinated
   deployment controls. Drain in-flight operations. Keep logbooks, source evidence,
   immutable assets, histories and queued work. Capture a recoverable database
   backup and verify the restore receipt before modifying live schemas.
4. Apply owner migration 022, RockDev migration 417, RockDB migration 057 and
   Rockingest engine schema 57. Apply the updated owner runtime grants. Migration
   022 leaves `climbing.contract_activation` version 2 inactive, fencing factual
   edits and automatic identity merges until the coordinated migration is ready.
5. Start the v2 owner and v2 adapters while external mutations remain paused.
   Drain RockDB's consensus-history outbox, recompute queue and current eligible
   vote outbox. The authenticated owner vote boundary can accept migration events
   before factual editing is enabled. No private entry content crosses it.
   Do not convert old manual overrides into votes or fabricate missing creation
   grades. Report unresolved identity mappings or missing creation evidence.
6. Preview the owner rebuild with `operator upgrade-contract-v2 MUTATION_UUID`.
   Review the changed-record count, missing-creation-grade count and state digest.
   Apply with `operator upgrade-contract-v2 MUTATION_UUID PREVIEW_SHA256` using
   the same owner epoch. The operator reads its database URL from the existing
   private `CLIMBING_DATABASE_URL_FILE`; execute it in the released image.
7. Check representative mixed rocks, unlocated climbs, all generated container
   levels, source conflicts, five-voter consensus, lost quorum, private consent,
   exact-image cleanup, every expected annotation, and current topo legends.
   A legacy render is retained history and cannot acquire v2 publication proof
   merely through a schema migration. Verified source subsets remain visible as
   provisional originals until their processed render passes the new proof gate.

## Qualify guide access and maps

A legacy RockDev topo line can predate the climbing owner. The upgrade preview
lists the active climbs whose original grade is unknown. For a retained native
creation request, provide a mode-0600 JSON file with contract
`rockdev.historical-creation-requests.v1` and a `requests` array. Each entry
contains the canonical `recordId` and the original `creationRequest` envelope.
Run `operator upgrade-contract-v2 MUTATION_UUID - /private/creation.json` to
preview, then supply the preview SHA in place of the dash to apply. The owner
verifies the complete request against its immutable RockDev backfill receipt,
including the drawing and mutation IDs. A creation request can also prove the
author left the grade blank. Archived grades remain in the original history.

Apply owner migration 023 and RockDev migration 418. Install the identical pinned RockExplorer package in the assembler, API and both web builds. Qualify the geography server and its immutable navigation image together. The private pedestrian comparison reads the graph digest from the deployed image reference.

Page through `operator preview-guide-access "" 100` using the returned cursor. Preview the producer queue with `python -m rockingest_engine.guide_access_rollout --version UUID --limit 50`. Inspect the listed subject IDs and generations. After release approval, repeat with `--apply PREVIEW_SHA256` and use the returned `--after` cursor for the next page. This enqueues normal sealed assembly and preserves the original facts, source media, budgets, publication holds and immutable receipts. Exact historical map adoptions retain their existing scoped successor review.

Use the same accessible climbing record in both app fixtures. Verify a guidebook and a surveyed section, a reverse partial traversal, an estimated parking, a text-only walk, a dashed connector, direct original maps on four pages, and a continuous three-page drawing. Open each original, interrupt a paged delivery, then replay it. Check the owner revision after a real Trails edit and check the cached read on mobile. Keep the topo exact-image regression in this run.

## Activate and verify

Create a private mode-0600 JSON evidence file with these fields, populated only
from the actual completed checks:

```json
{
  "contract": "rocksuite.release-evidence.v2",
  "artifactIntegrity": "sha512-REPLACE_WITH_QUALIFIED_ARTIFACT_INTEGRITY",
  "applications": ["rockexplorer", "rockingest", "rockdev", "rockdb"],
  "upgradeMutationId": "REPLACE_WITH_APPLIED_UPGRADE_UUID",
  "ratingHistoryOutboxDrained": true,
  "checksPassed": true
}
```

Run `operator activate-contract-v2 /absolute/private/evidence.json`. The owner
requires a retained upgrade receipt before activation. Resume the v2 producer and
human adapters together; old source and editor wire writers remain rejected.
Confirm service health and browser behavior against the exact release digests.
Record inventory entries, visible canonical climbs and completed imports
separately. Do not report unfinished processing as source absence or delivery.

For an incorrect inferred merge, preview `operator reverse-merge MUTATION_UUID
MERGE_UUID`, inspect its digest, and apply with that digest as the final argument.
Reversal refuses intervening factual changes, preserves vote history and permanent
consensus locks, and prevents the automatic matcher from immediately repeating
the rejected identity pairing.

## Recovery and retention

On a failed check, leave external mutations paused and retain the failed release's
evidence. Prefer a forward correction. Restoring old binaries alone after new
mutations is not a safe rollback: their writers do not enforce this contract.
Any coordinated restore must reconcile or replay post-backup votes, edits,
deliveries and immutable media using the retained receipts, without losing IDs or
reopening grade editing. Preserve active and rollback artifacts under release
retention; remove only task-owned disposable validation resources by exact ID.

## Delivery rules 5 (package 2.1.0, migration 024)

1. Confirm the Valhalla allow-list against the pinned navigation image, and record
   the observed codes in rocksuite-v2.md ("Valhalla answers").
2. Pause owner deliveries. Release RockDB and RockDev with the identical 2.1.0
   bytes first: they read the new record fields (readers before the writer).
3. Release the geography API (the `network.traceComparison` and
   `network.routeBetween` RPCs; the old `network.compareTrace` stays for the
   previous owner). Then apply migration 024 and the updated runtime grants and
   activate the owner image; `main.ts` requires migration 24.
4. Release the Rockingest engine with the 2.1.0 assembler. Evidence issued before
   the owner release is not in the ledger and must be fetched again.
5. The producer withdraws its incomplete heads (`PENDING_COMPLETION`). Then
   preview the owner retirement with
   `operator retire-unverified-imports MUTATION_UUID`, review the per-source counts
   and the plan digest, and apply with
   `operator retire-unverified-imports MUTATION_UUID PREVIEW_SHA256`.
6. Resume deliveries. The legacy replay commands `repair-source-access` and
   `repair-source-integrity` are retired: they would recreate withdrawn imports.
