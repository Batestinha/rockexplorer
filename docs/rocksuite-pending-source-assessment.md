# Rules 9: named-sector pending source assessments (opt-in reader-first candidate)

The original publication archive may remain open, while a captured named sector has complete accounted original evidence. A complete evidence roster is not a finding of geographic position or of cartographic omission.

The producer can retain these two obligations without pretending the work settled:
- `climb.processing` has `element:'location'` or `element:'container_maps'`, `status:'PENDING'`, a stable key and reason, and `sourceAssessment:{sourceDocumentId,sourceSha256,scopeSha256,questionKey,originalsSha256,evidenceIds,sectorId}`. The source evidence is scoped to the precise current question. No authored coordinates are established merely by this declaration.
- `container.guideMaps` on the directly delivered named sector can have `status:'PENDING'`, reason, and an identical `source`. The root's paired pending container_maps entry is obligatory; the scope bears exact root and sector provenance. Present guidebook maps or independently verified absent maps are still governed by existing rules.
- Pending location is limited to a route/pitch on a named, separately evidenced physical cliff, with both positions unknown, no coordinate, footprint/measurement or verified location omission. A containing sector, parking, access trail, location hint and independently checked drawing do not become the cliff's position.
- Location/map pending is visible unfinished source work; it supplies neither an inferred empty public map nor an asserted source absence. `complete:false` is obligatory. Existing Rules 8 lines and marks can coexist where independently allowed; unrelated blockers continue to hold.
- Owner seal `pendingAssessmentBindings` contains the exact two or fewer work keys, elements, matching source bindings, and the reopened original roster (unique IDs, SHA-256, representation and role). The roster digest must match `originalsSha256`. The ordinary authenticated producer seal and Archive source receipts remain required. Existing verified location/map cannot be replaced by an open assessment.
- The default writer flag `CLIMBING_PENDING_SOURCE_ASSESSMENTS` is `off`. While off, the capability endpoint remains a strict Rules 8 response without the added field. After all applications and producer bundle are checked, set `on:readers-checked:<receipt>` separately; response then advertises Rules 9 and `pendingSourceAssessments:true`. Previously accepted keys replay before checking this gate. Legacy delivery Rules 5–8 remain decodable, with their original conditions.

The new reader package candidate does not activate any source ingestion. No historical delivery is rewritten. A model's apparent agreement with another model is not independent evidence of absence.

## Presentation

Consumers show independently scoped pending location and pending sector map
with separate labels and the retained reason, without reading them as absence,
a point, or a map. The thin sector ancestry carries its guide-map status to
adjacent records; a sibling never inherits another climb's location
processing. Navigation, access and details, child/topo rows and desktop/mobile
inventories use one shared presentation helper. Previously verified drawings,
parking, access paths, source maps and other media are not removed. Reader
install comes before enabling any producer or owner gate; older payloads remain
unchanged. A missing or malformed pending assessment is not inferred from
unlocated geometry.

The normal editor CREATE and EDIT (including batch and offline replay)
paths cannot originate, replace, remove or rebind receipt-only assessment
work. An exact copied source block is not a new manual correction: current
source processing remains authoritative through unrelated edits and later
signed resolution. A sector change cannot silently retarget an unfinished
source question; map preparation with an active source hold is read-only.
The separate facility ledger and legacy generic contribution/projection
writers cannot introduce these assertions. Replica reads decode already
accepted records but have no new write authority.

### 2.15.1 reader patch

2.15.0 remains immutable. The 2.15.1 reader patch additionally carries the
already accepted pending-only sector map assessment in the legacy owner
editor-place detail, list and ancestor chain. A descendant result receives
the exact sector's assessment on its breadcrumb;
the thin list and ancestor labels likewise retain the exact displayed name
mark (and no unrelated field marks), unrelated sectors do not.
These read projections neither imply map absence nor introduce a source
assessment, geographic point or permission. RockDev's owner-backed legacy
place search must use the ordinary scoped editor-place list and preserve its
opaque cursor and typed source state. The ordinary historical local search
continues to read legacy data independently. RockDB has no editor-place
contract; its public paths continue to use the shared explorer/record views.
Pin the 2.15.1 artifact for all reader installations before Rules 9 writes.
