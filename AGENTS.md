# Rockexplorer

RockSuite is the official collective name for Rockingest, Rockexplorer, RockDev
and RockDB; there is no fifth repository. Follow the accepted
[climb delivery direction](https://github.com/Batestinha/rockingest/blob/main/docs/rocksuite-climb-delivery.md).
**Raw Facts** remain internal to Rockingest. It assembles and validates
**RockSuite Records** expressed in the **RockSuite Language**, delivering one
**RockSuite Climb** with connected context. It must enforce those rules before
delivery and never use this service as a source-assembly or correction step.
Rockexplorer retains boundary validation, permanent identity, authoritative
records and human corrections. One climb is an import; genuine incompleteness
is explicit, while unfinished work remains pending or failed. Version 1.28.0 and
migration 019 enforce physical ownership and prepared source containers, topos
and approaches. The retained source projector serves editor contributions
only; Rockingest Raw Fact delivery is fenced.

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
