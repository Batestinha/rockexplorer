# Rockexplorer

RockSuite is the official collective name for Rockingest, Rockexplorer, RockDev
and RockDB; there is no fifth repository. Follow the accepted
[climb delivery direction](https://github.com/Batestinha/rockingest/blob/main/docs/rocksuite-climb-delivery.md).
**Raw Facts** remain internal to Rockingest. It assembles verified **RockSuite Records** using the pinned RockSuite v2 contract. RockExplorer owns canonical identity, source resolution, hierarchy completion, rating authority and shared presentation. The default writer retains complete-climb contracts from rules 5–7. The
2026-12-05 user decision adds separately gated rules-8 writes for an explicitly pending
source line, a cited provisional climb-to-cliff relationship and public review of marked
values. Ship the shared owner and application readers before enabling those writers.
Rules 9 additionally permits separately gated, exact source-scoped pending cliff
position and sector guide-map assessment work. It does not approve absence or map
coordinates, and the shared and application readers precede write activation.
No uncertainty grants geometry, a geographic position, invented physical identity or
another omission. Approach geometry still needs Valhalla comparisons against the owner's
evidence ledger. See [the rules-8 contract](docs/rocksuite-marked-pending.md) and
[the v2 cutover](docs/rocksuite-v2.md). Package 2.0.0 and migration 022 replaced the active v1 writer boundary while retaining immutable history. Climbing gyms are Rockingest-fed through `rocksuite.facility-contribution.v1` (facility rules 1, package 2.2.0, migration 025; user decisions 2026-11-19): see [the facility contract](docs/rocksuite-facility-contribution.md).

This repository owns the shared map, list, navigation and topo presentation and
the shared geographic service used by Rockdev and Rockdb. Geographic datasets,
published map layers, coordinate inspection, search, navigation assets, common
map processing and map appearance belong here. The service has its own database,
credentials and artifact namespace. Accept producer publications only through
versioned, authenticated, hash-verified boundaries; never read an application's
database or mutable storage. Legacy wire identifiers remain compatible.

Rockexplorer also owns the shared climbing model, source-claim semantics, stable
identities, corrections, relationships, lifecycle, media/topo references and
learning eligibility. Its climbing service and database are separate from the
geography service. Rockdev is the editor and RockDB the viewer. Application
adapters transport authorized commands and maintain offline caches; they must not
invent independent climbing rules. See docs/climbing-core.md for the staged
migration and its actual cutover status. Platform owns identity. Presentation code must not import the
backend or either application's contracts or APIs. Geographic backend packages
must not depend on Rockdev or Rockdb packages.

Use strict TypeScript and accessible React controls. Preserve common presentation
in this repository; expose capabilities for application-specific actions. Run
typecheck, unit tests and the browser parity fixtures before publishing a version.
Both consumers must install the same immutable release artifact and integrity.

Follow the host resource-hygiene instructions. Record and remove exact temporary
resources; retain published release artifacts.

## Discovery and climbing-place distinction

Follow the shared [discovery lead contract](https://github.com/Batestinha/rockexplorer/blob/main/docs/discovery-leads.md). Boulders, cliffs and gyms are climbing places. Busted belongs only to opportunities and search areas. Successful area containment or direct conversion consumes the lead and retains provenance on the resulting place; successful leads have no map visibility toggle. Separate legend toggles expose only busted search areas and busted opportunities. Archived climbing places never appear on the map.
