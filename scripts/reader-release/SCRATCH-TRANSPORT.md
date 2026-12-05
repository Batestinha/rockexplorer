# Registry scratch transport, first use and an interrupted v1 context

The linked context is an independently qualified hosted artifact. Scratch
transport previously normalized every local working-tree file to mtime 0.
The shared BuildKit local-file synchronization can reuse equal
path/mode/size/mtime bytes across releases. A genuine failed 2.15.1 layer
contained the prior 2.14 Vite manifest: both were 75,999 bytes at mtime 0
but their content hashes differed. The existing full compressed,
uncompressed, member, mode and complete roster verification correctly
refused before publishing a candidate tag.

The scratch layer now receives the exact approved context by deterministic
POSIX tar on stdin. Each source is opened with the existing bounded stable
file check, streamed once into the tar, counted and hashed; every tar member
retains its approved mode and epoch, root owner and complete path. The
immutable scratch identity includes the new transport recipe. The shared
guarded builder alone is used, with no base RUN/unpack or local-directory
context, and the same strict registry-layer verifier still checks every
result. The tar and private scratch staging are removed only by their exact
task-owned paths.

New prepare plans use the new recipe automatically. Existing approved
rebase plan and old per-role scratch plan are not modified. When the final
candidate tag and new scratch tag are authentically absent, a separate
amendment may admit the same source and existing signed base:

    python3 -B rebase_readers.py amend-scratch --plan REBASE --approve PLAN_SHA --role ROLE --approve-scratch OLD_ROLE_PLAN_SHA

If the old scratch tag exists, an independently measured content-mismatch
receipt is required instead. Preserve the old tag and all old metadata.
Place the exact reviewed receipt in the private plan directory as
ROLE.scratch-failure-proof.json (exclusive file, no replacement), then:

    python3 -B rebase_readers.py amend-scratch --plan REBASE --approve PLAN_SHA --role ROLE --approve-scratch OLD_ROLE_PLAN_SHA --failed-scratch sha256:OLD_SCRATCH_DIGEST --failed-proof REBASE/ROLE.scratch-failure-proof.json --failed-proof-sha256 RECEIPT_SHA

Review the printed new role plan SHA + tag. Run using the same original
build plan and the new separately pinned amendment:

    python3 -B rebase_readers.py run --plan REBASE --approve PLAN_SHA --role ROLE --approve-scratch NEW_AMENDMENT_SHA --amended-scratch

A corrected first run writes separate ROLE.scratch-v2-init.json,
ROLE.scratch-v2-buildkit.json and the final ordinary role metadata only
after exact full verification. The old spec/receipt/tag are retained.
If interrupted after creating the new immutable scratch tag, repeat only
that exact approved command; it verifies that tag and bytes and never
blindly pushes another build. Candidate publication still refuses an
existing different manifest. If the old registry identity, proof, linked
artifact, signed parent, final tag or browser qualification changes,
fail closed. A role with an existing final metadata receipt cannot
acquire a replacement scratch. The original final six-role readback,
app-specific asset checks, both browser reports, and signed release gate
remain independently necessary.

### SDK 2.15.2 and newer

All six roles require three independently sealed reports from the same actual
hosted source and SDK pins: marked record, pending source assessment and marked
grades. Ingress, plan/rebase verification and signing/stage verification reopen
each file by exact digest and enforce all four desktop/mobile app controls.
The pending assessment report must also establish the independently positioned
map control; the grade report must demonstrate the RockDev editor and both
apps' source conversion, per-pitch marks and unaffected sibling/community grade.
Older version-specific report contracts remain supported. Rollback continues
to rely on the already installed signed release and exact previous release,
not the availability of a candidate report.
