# Unverified readings (plan, 2026-11-20)

Status: DRAFT design for review by e7 (contract), ingestion quality (Rockingest mapping) and 032a79 (RockDB and Rockdev
display). Owner and core side: a2. Nothing here is implemented yet.

## Why

User decision, 2026-11-20 ~13:15Z ("Hold until marked"). Some Rockingest readings could not be verified:

- settled review-loop roots and budget-exhausted roots;
- doubtful facts that automatic mode would approve.

They must not reach the owner as plain, verified-looking values. They are held, with a visible reason in Rockingest,
until the owner and both apps can mark them "unverified". Then they flow automatically, marked.

Today the doubt is lost in `packages/climb-assembly`, which reads neither `uncertain` nor `verificationNote`. Only these
carry doubt to the owner:

- `sourceGradeFindings` (review notes; they never change the grade);
- `sourceResolution.unresolved` (conflicting sources, owner-derived);
- establishment `uncertain` and spatial precision (`SKETCH`, `APPROXIMATE`).

## Decisions in this design

1. **The mark is per field, not per record.**
   - A producer marks the exact fields it delivers unverified.
   - The owner derives a record-level summary from those field marks.
   - Whole-record doubts stay HELD in Rockingest, exactly as today: identity, existence, containment, whereabouts. The
     delivery rules exist so that a record is safe to show at all, and an "unverified record" mark would let a doubtful
     identity through. If ingestion quality finds a real class of whole-record readings, it gets its own scope later
     (contract minor), not in v1.
2. **Only the owner writes the record-level mark,** as with `obsolete`, `ratings` and `sourceResolution`.
   - The producer states doubt on its own contribution. It never writes the record field.
   - The owner works out which shown values come from an unverified reading.
3. **The mark follows the shown value, not the claim.** A field is marked only while the value people see comes from an
   unverified reading, and nothing independent confirms that value (see Clearing).
4. **Some fields cannot carry the mark.** They keep their existing rules:
   - **Geometry** (`line`, `pathSections`, `traceComparisons`, approach records): "no unverified geometry; the climb
     waits" (user, 11-18, delivery rules 5). The only unverified line remains the dashed NO_ROUTE connector.
   - **Position** (`spatial`, `establishment`): doubt maps to the existing precision tiers (`APPROXIMATE`, `SKETCH`) and
     establishment `uncertain`, already shown as "por confirmar". A second mark would duplicate them.
   - **Identity and structure** (`kind`, `parentId`, `climb`, `rock`, `sectorId`, `sectorIds`, `parkingId`,
     `segmentIds`, `variantOfId`, `media`, `sources`): stay held.
5. **The vocabulary is the one already used for connectors:** "Unverified" / "Não verificado".

## Wire: producer side (source-contribution.v2, additive)

`RockSuiteRecordSchema` gains an optional `unverified`, beside `assertedFields`:

```json
"unverified": [
  {"field": "grade", "reason": "SETTLED_UNREVIEWED"},
  {"field": "characteristics", "key": "LANDING", "reason": "DOUBTFUL", "note": "landing read as flat or sloping"}
]
```

- `field`: one of `name`, `description`, `grade`, `printedLabel`, `characteristics` (needs `key`, a characteristic
  key), `information` (needs `key`, one of `accessRules`, `history`, `equipment`, `descents`), `roped`, `route`,
  `pitch`, `cliff`.
- Any other field refuses the delivery with 422 `climb_rules_refused`, reason `unverified_field_not_markable`.
- `reason`:
  - `SETTLED_UNREVIEWED`: a review-loop or budget root settled without a decision.
  - `DOUBTFUL`: automatic mode approved a fact the reading marked uncertain.
  - The set is closed. A new reason is a contract minor, and strict readers come first.
- `note`: optional, 1–200 characters, trimmed plain text, no line breaks. It is the producer's own words. It is shown
  only in the record's ingestion details, never inline.
- Each path must be unique. The field must be stated by that record: listed in `assertedFields` when present, otherwise
  non-empty. Otherwise the delivery is refused with reason `unverified_field_not_stated`.
- At most 100 entries per record.
- Validation lives in `validateCurrentClimbDelivery` (`src/climbing/climb-delivery.ts`). The owner copies the list onto
  the stored `Contribution` (`src/climbing/record-state.ts`, `ContributionSchema.unverified`), the same way
  `assertedFields` is carried (`services/climbing-api/src/store.ts`, about line 617).

No new route and no new envelope version: v2 readers that know the key accept it, and strict readers that don't refuse
it. That is why readers ship first (see Order).

## Record: owner side

`ClimbingRecordSchema` gains an optional, owner-issued `verification`:

```json
"verification": {"unverified": [
  {"field": "grade", "reason": "SETTLED_UNREVIEWED", "sourceIds": ["<uuid>"], "since": "2026-11-21T10:00:00Z"},
  {"field": "characteristics", "key": "LANDING", "reason": "DOUBTFUL", "sourceIds": ["<uuid>"], "since": "…", "note": "…"}
]}
```

- `resolveRecordState` computes it. It is absent when nothing is unverified, so no current record changes when the
  release lands.
- `since` is the owner time the path was first marked. It is kept across re-deliveries that keep the mark.
- Sources cannot state it. The existing refusal "Resolved fields and rendered publications are owner-issued"
  (`climb-delivery.ts`, about line 122) adds `verification`.

**A path is unverified iff all of these hold:**

1. The winning claim for the shown value (source resolution; for `characteristics` and `information`, the claim for
   that key) is an active contribution that lists the path in `unverified`.
2. No active contribution states the same value without listing the path. A second, verified reading confirms it.
3. No person corrected the field: the key is present in `corrections`, as for `sourceResolution.unresolved`. A
   correction of all `characteristics` clears every characteristic key.
4. No person confirmation matches the current value (see Clearing).
5. For `grade` and the `QUALITY` characteristic, the shown value's basis is the source baseline. Once votes establish a
   consensus (`ratings.*.status`), the people's value is what is shown, so it is not marked.

An unverified reading never counts as establishing evidence. The owner checks that an unverified source grade or quality
does not set `gradeEverEstablished`, which locks Rockdev editing.

## Clearing

- **A later reading verifies it.** The climb's next delivery (an UPSERT, even with the same value) replaces the
  contribution. A path no longer listed is no longer marked. This covers Rockingest re-reading the value and a person
  deciding it in Rockingest review.
- **A person edits the field** in Rockdev: the correction wins (rule 3).
- **A person confirms it without changing it**, using a new editor command in `rocksuite.editor-command.v2`:
  ```json
  {"operation": "CONFIRM", "id": "<record>", "expectedRevision": 7, "paths": [{"field": "grade"}]}
  ```
  - The owner stores `confirmations: [{field, key?, valueSha256, actorId, at}]` on the record state, outside the record.
    `valueSha256` is the `canonicalValue` hash of the path's shown value at commit.
  - A confirmation holds only while the shown value hashes the same. If the source later delivers a different value,
    the confirmation lapses, and the new value is marked again if its reading is unverified.
  - A confirmation never freezes the value, which is why this is not a correction.
- **A WITHDRAW** retires the climb as always.

## Presentation (core, shared by both apps)

One helper decides, and one component shows it:

- `fieldVerification(record, field, key?)` returns the entry or `undefined`. Exported from the core root.
- `<UnverifiedTag/>`: an antd `Tag` with the "Não verificado" text, class `rockexplorer-unverified-tag` and
  `data-unverified-field`. Its tooltip is the reason line.

Where core shows a marked value, it shows the tag next to it:

- **Record details** (`RecordDetails.tsx`): the name heading, grade, description, each characteristic tag, information
  rows and the roped details.
- **Summary alert:** at the top of the details, like "Source preference unresolved", with type `info`.
  - EN: "Some details are not verified: {fields}"
  - PT: "Alguns dados não estão verificados: {fields}"
  - Field names are localized: Name/Nome, Grade/Grau, Description/Descrição; characteristic and information names use
    their existing labels.
- **Reason lines** (tooltip and details):
  - `SETTLED_UNREVIEWED`. EN: "Rockingest could not confirm this reading in the guide". PT: "O Rockingest não conseguiu
    confirmar esta leitura no guia".
  - `DOUBTFUL`. EN: "Read from the guide with doubts, not yet reviewed". PT: "Lido do guia com dúvidas, ainda não
    revisto".
  - The producer `note` appears only in `IngestionDetails`.
- **List rows** (`ListView`): the tag appears when the row's shown name or grade is marked.
- **Characteristic chips** (`CharacteristicTags`): a marked chip gets the tag inline, for example "1 de 3 estrelas ·
  Não verificado".
- **Map labels:** a label whose text is a marked name or grade gets the " · Não verificado" suffix. This uses the same
  template mechanism as the connector label (`unverifiedConnectorLabel`), passed by `MapView`, so the apps pass nothing
  new.
- **Search and filters** still use marked values. A "verified only" filter is a possible follow-up, not in v1.
- **With `obsolete`:** the obsolete notice stays first, and the field tags still show.

App-owned displays must use the same helper:

- RockDB's `apps/catalog-web/src/catalog-access.ts` and any app-side list;
- Rockdev's editor: a tag on the field input, plus a "Confirm" / "Confirmar" action that sends `CONFIRM`. Editing the
  field clears the mark through the correction.

## Owner tools and gate

- **Flag** `CLIMBING_UNVERIFIED_READINGS`:
  - Off (the default): a delivery carrying `unverified` is refused with 422 `climb_rules_refused`, reason
    `unverified_readings_disabled`. Rockingest keeps holding, nothing is lost, and `verification` is never emitted.
  - On: accepted and derived. It is switched like the obsolete flag (`on:readers-checked:<who>@<time>`).
- **Operator `unverified-audit`:** read-only. Counts marked paths by field, reason and source. It checks that every
  `verification` entry matches a stored contribution and that no non-markable field is marked. Exits 1 on a mismatch.
- **Release preview** proves no writes (counters before = after). With the flag off, the release changes no record:
  `records md5` is unchanged.

## Order (strict readers first)

1. **Core 2.6.0.** Schemas: `RockSuiteRecord.unverified`, `Contribution.unverified`, `ClimbingRecord.verification`,
   the `CONFIRM` command, and the record view. Also the helper, tag, details, list, chips, map suffix and translations.
   Owner code ships behind the flag, off.
2. **Readers vendor 2.6.0,** each checked against a fixture record carrying `verification` and a delivery carrying
   `unverified`:
   - RockDB: the delivery relay validates with the vendored schema, and the catalog.
   - Rockdev: the API replica, the offline workspace build and the editor with Confirm.
   - The Rockingest assembler bundle (`packages/climb-assembly`). It is a strict producer-side reader, and it is still
     pinned to 2.0.0, so it must move before it can emit. The engine's Python contract copies too, where they
     validate records.
3. **Owner release** with the flag off: preview proof, then live.
4. **e7 switches the flag on** once all readers are confirmed live.
5. **Ingestion quality maps** `uncertain` and `verificationNote` to `unverified` in `climb-assembly`.
   - A doubtful position maps to the precision tier, not to the mark.
   - Held readings then flow automatically, paced by #370's pacing.
6. **Browser gate**, RockDB and Rockdev, desktop and phone. A sample of each markable field shows the tag. On Rockdev,
   Confirm clears it and Edit clears it. A changed value marks it again.

## Open questions

- Does ingestion quality need a field this list cannot mark (for example a route length inside `roped`)? Add it before
  step 1, because the field list is part of the strict schema.
- Should the record's ingestion details show the producer `note` to everyone, or only to signed-in reviewers?
- Is a verified-only filter wanted in RockDB search? Not needed for the user's decision.
