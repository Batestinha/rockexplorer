# Approach placeholder names (plan, 2026-11-20)

032a79 found that most owner approaches are named exactly `Approach`. That English word is then shown as the title on
Portuguese pages. e7's default, given for the user: a one-off, audited owner normalisation. The exact name `Approach`
becomes an empty name, but only on approaches whose name came from a producer, never on a name a person typed or changed.
A read-only preview runs first and proves that only those records change. Then the normalisation is applied.
In parallel, Rockingest stops sending the placeholder (ingestion quality), and core shows a localized fallback for
unnamed approaches (032a79, 2.8.x).

## What the data says (live owner, read-only, 2026-11-20 20:07Z, change sequence 231336)

| | count |
|---|---|
| APPROACH records | 545 |
| named exactly `Approach` | **472** |
| … DEVELOPMENT_ADVANCED (shown) | 95: 78 marked obsolete (legacy `source_access`) + 17 current (`rocksuite`) |
| … ARCHIVED | 377 |
| … with a person's name correction (`corrections.name`) | 0 |
| … `createdByHuman` | 0 |
| … touched by any person mutation | 0. Only owner services name them (records per operation: derivations 97, terminals 12, legacy detach 2, obsolete 78), and none carries a name |
| contributions on them | 475, every one stating `fields.name = "Approach"` |
| … `source_access:` (owner's legacy projection) | 443: 78 active, 365 withdrawn |
| … `rocksuite:` (v2 producer) | 32 from 2 sources: 17 active, 15 withdrawn |
| records with two contributions | 3 |
| PATH_SEGMENT named `Approach segment` | 0 of 159 |
| other approach names | 73 records, all real ("Acesso Cara Norte", …), untouched |

032a79's "394 current" is 377 archived + 17 not obsolete. Only 95 approaches are shown today. The other 377 are archived.

## Readers refuse an unnamed approach today (corrected 20:35Z)

The first draft said an empty name was valid in every reader. **That was wrong.** `name` is `z.string().trim().max(240)`,
but `ClimbingRecordSchema`'s record-level refinement (`src/climbing/model.ts:226`, unchanged since 2.0.0) refuses an empty
name on every kind except climbs, BOULDER and CLIFF: "A container needs a name; climbs and physical rocks may be unnamed".
The 92 PROBLEM and 14 ROUTE records with empty names are climbs, so they prove nothing for approaches.
Ingestion quality hit this producer-side: on Rockingest's 2.4.4 bundle, an unnamed approach fails as `assembly_failed`.

Checked with the full schema, on live records (one current `rocksuite` approach, one obsolete approach, one archived
approach, and one path segment), unchanged and with `name: ''`:

| core | who reads with it | unchanged | `name: ''` |
|---|---|---|---|
| 2.4.4 | Rockingest bundle (train 15) | OK | refused (all four) |
| 2.6.6 | RockDB, Rockdev | OK | refused (all four) |
| 2.6.7 | owner r266 (live) | OK | refused (all four) |
| 2.8.0 / 2.8.1 | owner r271, the apps next, Rockingest 15b | OK | refused (all four) |

So an unnamed APPROACH or PATH_SEGMENT needs a **core change first**: they may be unnamed. That loosens a reader, so
readers go first like everything else. The owner must not normalise a single name, and no producer may deliver one,
until every reader runs that core.

## Where the placeholder comes from

No source prints `Approach`. The word is a substitution for "no name stated":
- owner `services/climbing-api/src/source-access.ts:102`: `fields('APPROACH',claim.name??'Approach')`, and `:112` `'Approach segment'`;
- Rockingest `packages/climb-assembly/src/source-access.ts:122` / `:134`: the same code, copied;
- owner `services/climbing-api/src/legacy-backfill.ts:167` / `:178`: `a.name||'Approach'`. No live contribution comes from this path today.

So setting a stored contribution's `fields.name` to `""` restores what the source actually stated: nothing. That is not
the owner overriding a producer.

The keys stay stable: an approach's `source_access:` key hashes the input key, the observation and the role, never the name.

## Change

0. **Core (2.8.2, with 032a79's unnamed-approach fallback):** `model.ts:226` also exempts `APPROACH` and `PATH_SEGMENT`.
   An access line is not a container; an unknown name is an absent fact, never a generated one (`path-name.ts`).
   Every other kind still needs a name; the message is unchanged. Tests: '' passes for APPROACH and PATH_SEGMENT; SECTOR,
   AREA, REGION and PARKING with '' are still refused.

Owner (next owner release, the SAC/exposure one, on core ≥ 2.8.2; no extra lane cycle):

1. **Stop making it:** `claim.name??''` / `a.name||''` at the four owner sites above. Ingestion quality makes the same
   change in Rockingest's climb-assembly. It is delivered only once the owner runs core ≥ 2.8.2, because the owner's intake
   validates with the same schema. It must also be live before the normalisation, or a re-delivery of the 17 `rocksuite`
   climbs would state `Approach` again.
2. **Operator command `approach-placeholder-names [--apply]`**, through `persistGraph` (the owner write funnel):
   - **Scope** S = APPROACH records whose `record.name === 'Approach'`, with no `corrections.name`, not `createdByHuman`,
     no mutation by a non-service actor naming the record, and every contribution naming it `Approach` (or not naming it).
   - **Each excluded record is counted and reported by reason.** The expected exclusions today are 0 for every reason.
   - **For each record in S:** every contribution with `fields.name === 'Approach'` gets `fields.name = ''`. The
     contribution's `key`, `revision`, `publicationDate`, `withdrawn` and `claimIds` are unchanged. The record is
     re-resolved with `resolveRecordState`, so `record.name` becomes `''` and the record revision goes up by 1.
   - **Mutation:** one audited mutation `APPROACH_PLACEHOLDER_NAMES`, actor `service:rockexplorer:approach-placeholder-names`,
     listing the records (the same shape as `APPROACH_DERIVATIONS`).
   - **Untouched:** derivations (obsolete marks, terminals, preference), visibility, stage, every other field.
   - **Idempotent:** a second run finds S empty.
   - The same scan covers PATH_SEGMENT `Approach segment`, which is 0 today.
3. **Reader gate:** the command refuses without `--readers-checked '<who/when>'`, which is recorded in its mutation (the
   house `on:readers-checked:` pattern). There is no runtime flag: the output only changes when the command is applied.

## Order

1. Core 2.8.2: step 0 plus the localized fallback (`givenApproachName` treats '' and the exact `Approach` as no name).
2. **Every reader on ≥ 2.8.2:**
   - RockDB and Rockdev (the 2.8.2 adoption releases), with Rockdev web live a few days so phones' offline copies refresh
     (the guide-drawing flip's condition);
   - Rockingest's bundle (train 15b, still sending the placeholder);
   - the owner (API and operator, the next owner release).
3. Rockingest stops the placeholder (the train after 15b, once the owner accepts '').
4. Preview (below). 5. Apply, with `--readers-checked`. 6. Audit + browser check.

## Preview: read-only, and it proves it

One outer transaction, inner COMMIT → SAVEPOINT, final ROLLBACK (the house pattern). The counters are captured before,
inside, and after the rollback: `changes` max sequence, watermark sum/count, `mutations`, `approach_evidence_receipts`,
md5 of `id:revision` over the records.

Expected inside the transaction, at today's numbers (recount at preview time; the bar is *exactly the scope set*, not the literal number):
- scope 472 (95 shown: 78 obsolete + 17 current; 377 archived); exclusions 0 / 0 / 0 / 0;
- contributions rewritten 475 (443 `source_access` = 78 active + 365 withdrawn; 32 `rocksuite` = 17 + 15);
- approaches named `Approach`: 472 → 0; approaches named `''`: 0 → 472; the other 73 approach names are byte-identical;
- records whose revision went up = exactly S (472). The md5 of `id:revision` over every record outside S equals before;
- `changes` +472 rows, one per id in S; `mutations` +1; watermarks and receipts unchanged;
- 0 changes on PATH_SEGMENT and every other kind; `derivations` byte-identical on all 472;
- reader check: every changed record parses with the core every reader runs then (≥ 2.8.2). Before step 2 is done the
  command refuses to run at all.

After the rollback, every counter must equal its before value. The command writes nothing outside the transaction.

## Apply and audit

- Apply = the same transaction, committed. Then: approaches named `Approach` = 0; a rerun gives scope 0; border audit unchanged.
- Rockingest's next compare/re-delivery of the 17 `rocksuite` climbs states `''`, which is a no-op against the
  normalised contribution. Ingestion quality confirms there is no churn after one cycle.
- Browser (real RockDB and Rockdev; the Rockdev probe blocks `/api/vN/rockdev/offline/workspace`): one current `rocksuite`
  approach and one obsolete `source_access` approach each show the localized fallback, with no "Approach" left.

Rollback: re-applying the 475 old `fields.name` values from the preview's saved list is the inverse (also through
`persistGraph`). The list is written to the run's evidence directory before the apply.
