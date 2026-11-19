# rocksuite.climb-obsolete.v1

A producer's announcement that a release changes some of its climbs. The owner keeps their current records shown, marked
obsolete ("awaiting an update from <source>"), until the producer delivers them again. Owner: `climbObsoleteNotice` in
`services/climbing-api/src/store.ts`. Schemas: `src/climbing/obsolete.ts`. Agreed with Rockingest on 2026-11-19.

## Route

`POST /v1/climbing/climb-obsolete-notices`, with the Rockingest producer Bearer exactly as for climb deliveries. RockDB
relays the same path, checking the body against the vendored schema and forwarding it unchanged. Body limit 256 KiB. The
owner answers 503 `obsolete_records_disabled` until obsolete records are switched on (see climbing-core.md).

## Request

```json
{"contract":"rocksuite.climb-obsolete.v1","schemaVersion":1,
 "sourceId":"<uuid>",
 "climbIds":["<permanent climb id>"],
 "producerGeneration":"<1–64 of [A-Za-z0-9._:-]>",
 "reason":"<1–200 characters, trimmed>",
 "issuedAt":"<ISO 8601 with offset>"}
```

- `climbIds`: 1–1000 unique, permanent ids. An alias of a merged climb refuses the whole batch with 409
  `climb_identity_merged` `{detail:{climbIds}}`.
- `issuedAt` more than five minutes ahead refuses with 400 `notice_issued_in_future`. A malformed body gets 400.

## Receipt

```json
{"contract":"rocksuite.climb-obsolete-receipt.v1","schemaVersion":1,"sourceId","producerGeneration",
 "marked":[{"climbId","records":0}],"replayed":["climbId"],"alreadyCurrent":["climbId"],"notDelivered":["climbId"],
 "through":"<changes sequence>"}
```

- `marked`: the climb's current contributions (the climb and each record in its head's `context_ids` that the producer
  contributes; references are never marked) now carry the mark; `records` counts those that changed.
- `replayed`: this (sourceId, climbId, producerGeneration) was applied before. Nothing changes, even if the mark has since
  cleared.
- `alreadyCurrent`: a delivery of the climb was received at or after `issuedAt`. Nothing is marked.
- `notDelivered`: no head, or the head is a WITHDRAW (including PENDING_COMPLETION). Nothing to mark. These are not
  recorded, so the same notice may mark them after a later delivery.

## Clearing

- A delivery that carries a record (an UPSERT, even unchanged) clears that record's mark.
- The climb's next delivery (UPSERT or WITHDRAW) removes the climb from every mark it made. A mark no climb holds any
  more is gone.
- A WITHDRAW retires as always.

## Order

Notify, then re-assemble. If a delivery lands first, the `issuedAt` guard reports `alreadyCurrent`, so no stale mark is
left behind.
