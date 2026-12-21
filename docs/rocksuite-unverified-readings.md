# Unverified readings (plan, 2026-11-20)

Rules 8 add a cited provisional cliff relationship and a separate public pending-review
disposition under reader-first writer flags. See the [2026-12-05 contract](rocksuite-marked-pending.md)
for this exception to the historical frozen field list, and for reader and owner requirements.

Status: shape APPROVED by e7 (contract) and 032a79 (RockDB and Rockdev display), 2026-11-20. The markable field list is
FROZEN after ingestion quality's census (step 0, done). Owner and core side: a2. Implemented in core 2.6.0 (branch
feat/unverified-readings-20261120); see docs/climbing-core.md, "Unverified readings".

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
   - **Geometry** (`line`, `pathSections`, `traceComparisons`, and the segments and links of access records): "no
     unverified geometry; the climb waits" (user, 11-18, delivery rules 5). The only unverified line remains the
     dashed NO_ROUTE connector.
   - Access TEXT can be marked: an APPROACH's or PARKING's `name` and `description`, and an approach's
     `APPROACH_*` characteristics (032a79's review).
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

- `field` and `key` (FROZEN 2026-11-20 after ingestion quality's census):
  - `name`, `description`, `grade` (value and system together), `printedLabel`: no key. Any record kind that states
    them, access records included.
  - `characteristics`: key = a characteristic key (`QUALITY`, `ROCK_TYPE`, `LANDING`, `MORPHO`, `APPROACH_*`, …).
  - `information`: key = `accessRules`, `history`, `equipment` or `descents`.
  - `roped`: key = a RopedClimb property (`protectionStyle`, `lengthMetres`, `boltCount`, `gearNotes`, `firstAscent`,
    `obligatoryGrade`, `aidGrade`, `seriousness`, `equipmentObservations`, `ropeLengthMetres`).
  - `cliff`: key = `heightMetres`, `aspectDegrees`, `notes` or `routeKinds`.
  - `climb`: key = `locationHint` only. It is markable only when the climb has OTHER whereabouts: a cited point or
    footprint (`hasClimbLocation` without the hint), or a delivered rock (`ownership: ROCK`). When the hint is the climb's
    only whereabouts, a doubt about it is a doubt about where the climb is, a whole-record doubt. Such a delivery is
    refused with reason `unverified_whereabouts` and stays held.
  - Route and pitch structure (`route`, `pitch`: pitches, belays) is structure and stays held.
- Any other field or key refuses the delivery with 422 `climb_rules_refused`, reason `unverified_field_not_markable`.
- `description` is one text assembled from several facts (labelled "History: …", "Hazards: …", "Access: …"
  paragraphs). v1 marks the whole text. The `note` names the doubtful part. Over-marking is the safe direction;
  per-paragraph marks would need a schema change and are not in v1.
- `reason`:
  - `SETTLED_UNREVIEWED`: a review-loop or budget root settled without a decision.
  - `DOUBTFUL`: automatic mode approved a fact the reading marked uncertain.
  - The set is closed. A new reason is a contract minor, and strict readers come first.
- `note`: optional, 1–200 characters, trimmed plain text, no line breaks. It is the producer's own words. It is shown
  to everyone in the record's ingestion details (agreed by e7 and 032a79), never inline.
- Each path must be unique. The field must be stated by that record: listed in `assertedFields` when present, otherwise
  non-empty. Otherwise the delivery is refused with reason `unverified_field_not_stated`.
- At most 100 entries per record.
- Validation lives in `validateCurrentClimbDelivery` (`src/climbing/climb-delivery.ts`). The owner copies the list onto
  the stored `Contribution` (`src/climbing/record-state.ts`, `ContributionSchema.unverified`), the same way
  `assertedFields` is carried (`services/climbing-api/src/store.ts`, about line 617).

No new route and no new envelope version: v2 readers that know the key accept it, and strict readers that don't refuse
it. That is why readers ship first (see Order).

### Field census

Ingestion quality, 2026-11-20 ~15:05Z, read-only over all live sources. Full table with counts in
`~/plans/unverified-markable-census-20261120.md` on the laptop. Paths are from climb-assembly at rockingest 4fa93cb.

| Rockingest fact | Delivered path |
|---|---|
| name | `name` |
| source_label | `printedLabel` |
| grade, grade_system | `grade` |
| description, hazard, access, history, source_description / access / hazard / notes | `description` (labelled paragraphs) |
| opened_at, opened_by | `information[history]` (an OPENED event). NEVER `roped[firstAscent]`: opening or equipping is not evidence of a first ascent |
| first_ascent | `roped[firstAscent]` and `information[history]` (FIRST_ASCENT) |
| protection | `roped[gearNotes]`, roped climbs only; not delivered on area, cliff or sector subjects |
| climbing_discipline (roped) | `roped[protectionStyle]` |
| quality | `characteristics[QUALITY]` |
| rock_type | `characteristics[ROCK_TYPE]` |
| source_name_note | `characteristics[<the key it names>]` |
| source_morpho, drying_time, seasonal_suitability | `characteristics[MORPHO / DRYING_TIME / SEASONAL_SUITABILITY]` |
| location_description | `climb[locationHint]`, under the whereabouts condition above |

Outside the list, and held as today:
- subject_relation (`parentId`);
- rock_photo, topo_line, topo_feature, topo_reference (`media`);
- spatial_observation, map_position (position);
- climbing_discipline on non-roped records (record kind).

Not delivered at all, so no mark is needed: source_style, source_route_notes, climb_reference, status, source_grade,
source_date and the other free-form source_* fields.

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
  - **Permission:** the same as editing that field (`rockdev.curate`). Whoever may correct a value may also confirm it.
  - **Grades and quality** cannot be corrected in Rockdev: sources and votes decide them. Their marks clear by CONFIRM, by a
    re-delivery without the mark, or once votes establish the value.
  - **Online only in v1,** because it needs the owner's `expectedRevision`. Offline, Rockdev shows the action as
    unavailable and does not queue it. Offline edits still clear the mark through the correction when they sync.
- **A WITHDRAW** retires the climb as always.

## Presentation (core, shared by both apps)

One helper decides, and one component shows it:

- `fieldVerification(record, field, key?)` returns the entry or `undefined`. Exported from the core root.
- `<UnverifiedTag/>`: a `Tag` from `@topomare/ui` with the "Não verificado" text, class `rockexplorer-unverified-tag` and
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
  - The producer `note` appears only in `IngestionDetails`, visible to everyone.
- **List rows** (`ListView`): the tag appears when the row's shown name or grade is marked.
- **Characteristic chips** (`CharacteristicTags`): a marked chip gets the tag inline, for example "1 de 3 estrelas ·
  Não verificado".
- **Map labels:** a label whose text is a marked name or grade gets the " · Não verificado" suffix. This uses the same
  template mechanism as the connector label (`unverifiedConnectorLabel`), passed by `MapView`, so the apps pass nothing
  new.
- **Search and filters** still use marked values. A "verified only" filter is a possible follow-up, not in v1.
- **With `obsolete`:** the obsolete notice stays first, and the field tags still show.

App-owned displays must use the same helper:

- RockDB: `apps/catalog-web/src/catalog-access.ts`. 032a79 deletes the dead `ExplorerRelated` card in ExplorerDetails
  rather than mark it.
- Rockdev (032a79):
  - the editor inputs, with the tag and a "Confirm" / "Confirmar" action that sends `CONFIRM`; editing clears the mark
    through the correction;
  - the offline problem cards (`fieldProblems`: name, grade, description);
  - `SharedApproachPanel`, for approach name and description;
  - an "Update RockDev" prompt in place of a raw error when a saved vault meets a workspace contract it cannot read.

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

0. **Field census** (e7's condition 1): ingestion quality confirms every doubtful kind has a path. Only then is the
   schema frozen and core 2.6.0 built.
1. **Core 2.6.0.** Schemas: `RockSuiteRecord.unverified`, `Contribution.unverified`, `ClimbingRecord.verification`,
   the `CONFIRM` command, and the record view. Also the helper, tag, details, list, chips, map suffix and translations.
   Owner code ships behind the flag, off.
2. **Readers vendor 2.6.0,** each checked against a fixture record carrying `verification` and a delivery carrying
   `unverified`:
   - RockDB: the delivery relay validates with the vendored schema, and the catalog.
   - Rockdev: the API replica, the offline workspace build and the editor with Confirm. 032a79's fixture: a record with
     `verification` on the grade, one characteristic and one information row, through the V16 offline manifest round
     trip (parse, digest, vault seal and open).
   - The Rockingest assembler bundle (`packages/climb-assembly`), 2.0.0 → 2.6.0. This is its own Rockingest train,
     with e7's ASSEMBLY-PARITY PROOF: old and new bundles over the live candidates must give byte-identical records,
     apart from intended changes. Otherwise every climb's `dependencySha256` changes and a mass re-delivery follows.
     The engine's Python contract copies move too, where they validate records.
3. **Owner release** with the flag off: preview proof, then live.
4. **e7 switches the flag on** once all readers are confirmed live AND Rockdev web 2.6.0 has been live for a few days.
   Saved offline vaults re-validate on every load and live long; an old build would meet records it cannot read.
5. **Ingestion quality maps** `uncertain` and `verificationNote` to `unverified` in `climb-assembly`.
   - A doubtful position maps to the precision tier, not to the mark.
   - Held readings then flow automatically, paced by #370's pacing.
6. **Browser gate (e7),** added to e7's approach gate: RockDB and Rockdev, desktop and phone. A sample of each
   markable field shows the tag. On Rockdev, Confirm clears it and Edit clears it. A changed value marks it again.

## Settled questions

- The producer `note` is shown to everyone in the ingestion details (e7, 032a79): it explains why the value is
  unverified, and it is capped plain text.
- No verified-only search filter in v1 (e7).
- APPROACH and PARKING `name` and `description` are markable (032a79's question); their geometry and links are not.
- The markable field list is FROZEN after ingestion quality's census, with `climb[locationHint]` added under the
  whereabouts condition, and a whole-text `description` mark in v1.

### Dependent source-grade presentations (consumer-first extension)

A mark on the source grade follows the same literal when it is shown in a
child list, a pitch list, or its grade conversion. A legacy compact topo
presentation (without a mark field) suppresses the uncertain grade, while
the complete structured owner view retains it alongside its mark. Community
consensus/provisional community ratings are independent; when the old source
baseline is displayed separately, the exact source mark belongs with that
baseline, not the independent result. Derived route aggregates continue to
exclude uncertain pitch inputs. This is reader-only behavior; public marked
grade deliveries still require their own exact trusted writer contract and
independent private first positive plus adverse qualification.
