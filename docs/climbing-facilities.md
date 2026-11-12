# Public climbing facilities

`CLIMBING_FACILITY` is an artificial climbing venue, including board-only studios
and public outdoor walls. It is a leaf with an optional region/area parent, and
never a natural sector, boulder or cliff. Facilities cannot enter natural-rock
learning examples. Rockdev edits the owner's record; RockDB reads and downloads
that same record.

`facility` records operating status, public admission, address, web link, hours,
nullable climbing capabilities, board types, verification date, references and
explicit external identities. Null means unverified, not unavailable. Booking
and memberships open to the public qualify. A public listing requires an open
venue and public admission; unverified candidates stay private. Closing a venue
retains its identity and evidence. Record visibility is separate from admission.

The shared legend is **Climbing Gym / Rocódromo**. All map renderers, lists and
legends use the supplied artificial-holds artwork, with crashpad for bouldering
(including boards), quickdraw for ropes, or both. Unknown activities use the base
artwork. Every gear badge, including sport/trad, has the same 24 × 20 footprint.

## Reviewed Portugal seed

`data/facilities/portugal-2026-11-12.json` retains 31 directory candidates plus
Trama Plural. Twenty-two have public access evidence; ten remain private pending
confirmation. No claim of national completeness is made. Trama's two board
listings have one venue identity at Rua Abade Faria 28F, Lisbon. Coordinates from
venue directories are explicitly approximate (30 m uncertainty).

Operator evidence overrides stale directory capabilities: Crux lists Kilter and
MoonBoard; INWALL also offers ropes and auto-belay. Escalava's old directory
address remains private because its temporary wall and planned permanent venue
need separate location verification. No source text, images or ratings are copied.
References and review dates travel with the offline record.

The source policy is complementary evidence: OSM, Rock Climbing Portugal, board
directories and user reports. `osmFacilityCandidate` recognizes semicolon sport
tags but never infers public access. A board directory can contain private walls.
Names and nearby coordinates suggest review, never an automatic identity merge.
Only explicitly reviewed external IDs become aliases; subsequent source revisions
preserve human corrections through the normal contribution resolver.

## Owner operation

Deploy migration 016 and compatible consumers first. In the digest-pinned climbing
operator image, mount the exact reviewed manifest read-only (owner-readable mode
0600) and run:

```
node services/climbing-api/dist/operator.js import-facilities preview /input/manifest.json
node services/climbing-api/dist/operator.js import-facilities apply /input/manifest.json
```

Retain the preview, manifest SHA-256 and apply receipt with the release. The
bounded import uses source revisions, existing owner write transactions and
immutable mutation receipts. Unchanged entries do not write or bump revisions.
An external identity already owned by another venue aborts review. Updates must
advance the entry revision; the same revision cannot change its contents.
