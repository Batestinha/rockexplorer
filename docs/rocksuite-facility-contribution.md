# RockSuite facility contribution v1

Rockingest feeds climbing gyms (`CLIMBING_FACILITY`) to the owner: it reads its
gym sources, verifies each cited fact independently and assembles one record per
venue. The owner validates the record under facility rules 1, keeps every
accepted revision with its receipt, and resolves it against people's corrections
and the reviewed seed. The policy is in [climbing-facilities.md](climbing-facilities.md).
Package 2.2.0 carries the schemas and `validateFacilityContribution`
(`@batestinha/rockexplorer/climbing/facility-contribution`); migration 025 adds
the ledger. The climb contract (`rocksuite.source-contribution.v2`, rules 5) is
unchanged.

## Routes

Rockingest posts to RockDB (`ROCKDB_APPROVED_DELIVERY_ORIGIN`) with its delivery
token. RockDB relays the same paths to the owner with its producer credential,
the same way it relays climb deliveries.

| Route | Answer |
| --- | --- |
| `POST /v1/climbing/facility-deliveries` (≤ 1 MiB) | 200 receipt, or a refusal below |
| `GET /v1/climbing/facility-deliveries/:idempotencyKey/receipt?payloadSha256=` | 200 receipt, 404 `facility_receipt_unavailable`, 409 `facility_idempotency_conflict` |
| `GET /v1/climbing/facility-snapshot` | 200 snapshot |

The same idempotency key with the same payload replays its receipt. With a
different payload it is 409 `facility_idempotency_conflict`. `payloadSha256` is
the SHA-256 of the payload's canonical JSON (sorted keys) exactly as sent.
Strings must already be in the schema's normal form (trimmed); otherwise the
answer is 400 `facility_payload_not_normalized`.

## Producer seal

Before accepting, the owner calls the producer's existing climb seal endpoint,
`POST https://rockingest-provider:4103/internal/v1/climb-seal`. It uses the same
bearer token and a 10 s timeout, and sends:

```json
{"schemaVersion":1,"contract":"rocksuite.facility-seal.request.v1","idempotencyKey":"…","payloadSha256":"…"}
```

The producer answers `rocksuite.facility-seal.v1`:
`{schemaVersion:1, contract, idempotencyKey, payloadSha256, assemblyId, dependencySha256, generatedAt, expiresAt, evidenceSha256}`.

- `assemblyId` and `dependencySha256` equal the payload's assembly.
- `evidenceSha256` is the SHA-256 of the canonical JSON of the other eight fields.
- `generatedAt` lies within 120 s before or 30 s after the owner's clock.
- `expiresAt` is after now and at most 120 s after `generatedAt`.

On an UPSERT, every `sources[]` entry must also have a retained source copy:
`GET rockdb-media/v1/source-copies/:sourceDocumentId/receipt?sha256=`, checked as
for climbs. HUMAN approvals are confirmed with Platform. Any check that fails or
times out is 503 `source_evidence_unavailable`; retry with backoff.

## Envelope `rocksuite.facility-contribution.v1`

All objects are strict: unknown keys are refused.

| Field | Meaning |
| --- | --- |
| `schemaVersion`, `contract` | `1`, `rocksuite.facility-contribution.v1` |
| `idempotencyKey` | UUID of this delivery attempt's payload |
| `facilityId` | UUID: the producer's permanent venue identity. Contribution key `rocksuite-facility:<facilityId>` |
| `revision`, `revisionId`, `previousRevisionId` | Lineage of this facility; `previousRevisionId` is null exactly at revision 1 |
| `operation` | `UPSERT`, or `WITHDRAW` (revision ≥ 2 only) |
| `assembly` | `{id, recipe, rulesVersion: 1, dependencySha256, completedAt, assessmentIds}`; `assessmentIds` are the verification units used |
| `record` | `{id, revision (= revision), fields, aliases, evidenceIds, factEvidence}` |
| `sources` | 1–64 `{sourceId, sourceDocumentId, sha256}`, each source version once |
| `approvals` | May be empty (publication is automatic). HUMAN entries are verified |
| `withdrawal` | Required for WITHDRAW only: `{kind: SOURCE_RETIRED \| IDENTITY_ERROR, requestId, actorId, reason}` |

`record.evidenceIds` are the verified readings the record rests on.
`record.factEvidence` binds facts to them, with keys `name`, `website`,
`address`, `status`, `access`, `accessNotes`, `openingHours`, `capabilities` and
`boards`, each a non-empty list of `evidenceIds`.

`record.fields` is a full `RecordFields` of kind `CLIMBING_FACILITY`:

- `visibility` `PUBLIC`, `stage` `DEVELOPMENT_STARTED`, `generated` false;
- `description` `""`, `media`, `sources`, `establishment` and `characteristics` empty;
- `parentId` null, or an active REGION/AREA id;
- `spatial`: a point, precision `PRECISE` or `APPROXIMATE`, a non-null
  `horizontalUncertaintyMetres`, and `evidenceIds` naming the reading that gave the
  position;
- `facility`: a valid `FacilityDetails`.

## Facility rules 1

A new UPSERT that breaks a rule is refused with HTTP 422
`{"error":"facility_rules_refused","reason":"<rule>"}`. Hold the venue until its
inputs change. A WITHDRAW is not a reading and skips these rules.

| Reason | Rule |
| --- | --- |
| `facility_rules_version_required` | `assembly.rulesVersion` is 1 |
| `facility_copied_content_not_allowed` | no media and an empty description: no source text or images are copied (`accessNotes` and `openingHours` are short paraphrases) |
| `facility_record_shape` | a standalone facility as above |
| `facility_name_required` | the name as printed |
| `facility_position_required` | point, `PRECISE`/`APPROXIMATE`, uncertainty stated |
| `facility_position_evidence_required` | `spatial.evidenceIds` non-empty and within `evidenceIds` |
| `facility_reference_required` | at least one reference |
| `facility_reference_time_invalid` | every `checkedAt` ≤ `assembly.completedAt` |
| `facility_external_id_required` | at least one explicit outside identity |
| `facility_external_id_format` | each identity in its canonical form (below) |
| `facility_alias_not_explicit` | `aliases` is exactly `facility:<source>:<encodeURIComponent(id)>` over `externalIds` |
| `facility_evidence_unbound` | every `factEvidence` id is in `evidenceIds` |
| `facility_status_evidence_required` | a known status has `factEvidence.status` |
| `facility_access_evidence_required` | a known access has `factEvidence.access` |
| `facility_verification_unsupported` | a non-null `verifiedAt` has known status and access, equals some reference's `checkedAt`, and is ≤ `completedAt` |

`UNKNOWN` status or access is allowed without evidence; the venue then stays
unlisted.

Canonical outside identities:

| Source | Form |
| --- | --- |
| `ROCK_CLIMBING_PORTUGAL` | the `/gyms/gym/<slug>` slug: `^[a-z0-9]+(-[a-z0-9]+)*$` |
| `OSM` | `node/<n>`, `way/<n>` or `relation/<n>` |
| `OPERATOR` | the operator's host, lowercase, without scheme, port, path or a leading `www.` (IDN hosts in punycode), or `instagram:<handle>` |
| `BOARD_DIRECTORY` | `<directory>:<listing key as the directory shows it>`, e.g. `cruxcoach:Trama Plural:Tension` |
| `OTHER` | `<namespace>:<id>` |

## Identity

The owner resolves identity from explicit outside identities only: alias rows,
plus the aliases of any venue's current `externalIds`. On an UPSERT it collects
the venues those identities point at, together with the venue of the facility's
accepted head. The result decides the outcome:

| Venues found | Outcome |
| --- | --- |
| none, and `record.id` is new | the venue is created |
| exactly `record.id` | the venue is updated |
| one venue other than `record.id` | 409 `facility_identity_mismatch`, `detail.recordId` = the venue to deliver to (also when `record.id` was merged away) |
| two or more | 409 `facility_identity_conflict`, `detail.reason` `aliases_span_venues`, with `recordIds` and `aliases` |
| none, but `record.id` already exists | 409 `facility_identity_conflict`, `no_shared_identity` |

`record.id` belonging to another kind is `facility_identity_conflict`
(`record_not_a_facility`). A venue that already holds another active
`rocksuite-facility` contribution is `facility_identity_conflict`
(`venue_held_by_other_facility`, with `facilityIds`). On an identity conflict,
hold the venue with a visible blocker; a person resolves it in Rockdev, for
example by merging two venues. For a new venue, mint `record.id` once (for
example a UUIDv5 over the identity that established it). For a seeded venue, use
the owner id that the snapshot lists for its alias.

Aliases are permanent. A withdrawal hides the facility's values, but the
identities it added stay on the venue.

## Lineage and withdrawal

`revision` must be the head's revision plus 1 (1 without a head), and
`previousRevisionId` the head's `revisionId`. Otherwise the answer is 409
`facility_revision_conflict`, with `detail.currentRevision` and
`currentRevisionId`. A WITHDRAW needs an UPSERT head; otherwise it is 409
`facility_withdrawal_without_head`. Resend the last accepted record unchanged:
the owner withdraws the contribution and keeps its accepted values as history.

The record then resolves without the facility's values. People's corrections
and the seed remain; a venue with neither is archived. A later UPSERT of the same
facility restores it. Use `SOURCE_RETIRED` when every source of the venue is
retired, and `IDENTITY_ERROR` when the venue was assembled wrongly. A closure is
status `CLOSED`, never a withdrawal.

## Precedence at the owner

These rules apply to each value a contribution states. An unknown, null, empty
or `[]` value states nothing.

- People's Rockdev corrections win for the facility properties a person changed.
  Other properties keep following the sources.
- The newest `rocksuite-facility` contribution comes next, then the reviewed seed
  `reviewed-facilities:`. The producer does not copy seed values.
- `references` and `externalIds` accumulate across contributions, the
  facility's first.
- `verifiedAt` is the newest of a person's verification and the facility's.

## Receipt `rocksuite.facility-receipt.v1`

`{schemaVersion:1, contract, id, idempotencyKey, payloadSha256, facilityId, recordId, revision, revisionId, operation, outcome, recordRevision, published, receivedAt, through}`

- `outcome` is `CREATED`, `UPDATED`, `UNCHANGED` or `WITHDRAWN`.
- `published` is the unchanged visibility rule: open, admitting the public, and
  not archived.

## Snapshot `rocksuite.facility-snapshot.v1`

`{schemaVersion:1, contract, rulesVersion:1, through, facilities, heads}`

- `facilities` lists every `CLIMBING_FACILITY`, archived ones included, as
  `{id, revision, record, aliases, contributions:[{key, revision, withdrawn}], createdByHuman, corrected:{fields, facility}}`.
  - `record` is the resolved record.
  - `aliases` holds the alias rows plus the venue's `externalIds` aliases.
  - `corrected` names the record fields people corrected and, within
    `facility`, the corrected properties.
- `heads` lists every accepted facility head as
  `{facilityId, recordId, revision, revisionId, operation}`.

## Other answers

| Answer | Meaning |
| --- | --- |
| 400 `invalid_climbing_request` | the envelope does not match the schema |
| 409 `facility_parent_unavailable` | `parentId` is not an active REGION/AREA |
| 409 `REVISION_CONFLICT`, `DELIVERY_CONFLICT`, `SOURCE_REVISION_CONFLICT` | the owner's graph changed; assemble again from a new snapshot |
| 503 `source_approval_unavailable` | a HUMAN approval could not be confirmed |
| 401, 403, 413, 500 | as for climb deliveries |

Each refusal is logged once as `climbing-facility-delivery-refused`, with its
code and detail.
