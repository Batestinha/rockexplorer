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
Protection and gym-count badges share a pure-white background.
Gym counts use a compact 14 × 14 badge aligned with the lifecycle badge; only
three or more digits widen the count badge for readability.

## Rockingest-fed venues and verification

User decisions of 2026-11-19 make gyms Rockingest-fed. They replace the 11-12
policy of disabled automatic publication, quarterly human reverification and
corrections only in Rockdev:

1. Rockingest may set operating status and admission, and so publish a venue
   automatically. There is no human gate.
2. A checked source reading counts as verification. Rockingest sets
   `verifiedAt` to the capture time of the newest independently verified reading
   that established both status and admission, or leaves it null.
3. Rockingest may create venues that are not in the reviewed seed, keyed by
   explicit outside identities only, never by names or proximity.
4. For status and admission, the operator's own site outranks a directory, which
   outranks OSM. Rockingest applies this when it assembles a venue; a lower
   source fills only what a higher one leaves unknown.

Gym directory and operator pages are checked every seven days by Rockingest's
monitored-source workflows (10,080 minutes). Rockingest extracts cited facts,
verifies them independently and assembles one record per venue across its
sources. It delivers that record as `rocksuite.facility-contribution.v1`
(facility rules 1, package 2.2.0, migration 025); see
[rocksuite-facility-contribution.md](rocksuite-facility-contribution.md). The
owner validates it, keeps every accepted revision with its receipt, and records
it as the venue's `rocksuite-facility:<facilityId>` contribution. A re-check
delivers a new revision only when the venue's content changes.

Precedence at the owner, for each value a contribution states (an unknown,
empty or null value states nothing):

- people's Rockdev corrections win, per facility property a person changed;
- then the newest `rocksuite-facility` contribution;
- then the reviewed seed (`reviewed-facilities:`).

References and outside identities accumulate across contributions. A person's
verification ("Mark verified today") and a checked reading are both
verifications, and the newest one is shown. Reports of openings, closures or
changed access can still be corrected immediately in Rockdev; resetting the
correction hands the property back to the sources.

The visibility rule is unchanged. A venue is listed publicly only when it is open
and admits the public (`publicClimbingFacility`). Unknown status or admission
keeps it unlisted; the record stays visible in Rockdev. Both consumers display
the next verification date: three calendar months after `verifiedAt`, or due
immediately when there is none. An overdue date does not infer closure or
remove the venue. A closure is status `CLOSED`, never a withdrawal; Rockingest
withdraws its contribution only when every source of the venue is retired or the
venue was assembled wrongly.

The monitored website set supplements the existing weekly Portugal OSM dataset
check; an OSM refresh is not a gym publication. Global board directories need a
Portugal-scoped reading, since their private walls and world-wide entries must
not become public Portuguese gyms.

## Reviewed Portugal seed

`data/facilities/portugal-2026-11-12.json` retains 31 directory candidates plus
Trama Plural. Twenty-seven have public access evidence; five remain private pending
confirmation (CEM Maia, ADEB Braga, OneSoul, Vila Real, 100 Vertigens). No claim of national completeness is made. Revision 2 of Vertical
Wall (Olival Basto) and the municipal Areeiro/Casal Vistoso wall records the
user's report plus venue-listing and municipal evidence (2026-11-12). Revision 2 of
Penha Garcia (free municipal wall), Espinho and Escalava (memberships open to
anyone) records the operator and press evidence checked the same day. Trama's two board
listings have one venue identity at Rua Abade Faria 28F, Lisbon. Coordinates from
venue directories are explicitly approximate (30 m uncertainty).

Operator evidence overrides stale directory capabilities: Crux lists Kilter and
MoonBoard; INWALL also offers ropes and auto-belay. Escalava's directory
address is its current temporary wall (Premissa Híbrida, Rua do Laureano); the
permanent venue planned for 2027 will need its own location. No source text, images or ratings are copied.
References and review dates travel with the offline record.

The source policy is complementary evidence: operator sites, Rock Climbing
Portugal, board directories, OSM and user reports. `osmFacilityCandidate`
recognizes semicolon sport tags but never infers public access. A board directory
can contain private walls. Names and nearby coordinates never merge identities.
Only explicit outside identities become aliases: the reviewed seed's, and those a
source itself shows (a listing slug, an OSM element, a directory listing, the
operator's canonical host). Aliases are permanent; subsequent source revisions
preserve human corrections through the normal contribution resolver.

## Owner operation

Rockingest-fed venues need no operator step: the owner accepts them on its
facility delivery route. The reviewed seed remains the lowest-precedence
contribution. To change a seed entry, deploy migration 016 and compatible
consumers first. In the digest-pinned climbing operator image, mount the exact
reviewed manifest read-only (owner-readable mode 0600) and run:

```
node services/climbing-api/dist/operator.js import-facilities preview /input/manifest.json
node services/climbing-api/dist/operator.js import-facilities apply /input/manifest.json
```

Retain the preview, manifest SHA-256 and apply receipt with the release. The
bounded import uses source revisions, existing owner write transactions and
immutable mutation receipts. Unchanged entries do not write or bump revisions.
An external identity already owned by another venue aborts review. Updates must
advance the entry revision; the same revision cannot change its contents.
