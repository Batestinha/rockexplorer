# Rockexplorer

Rockexplorer is part of **RockSuite**, the collective name for Rockingest,
Rockexplorer, RockDev and RockDB. RockSuite has no separate repository.
The [RockSuite climbing model and delivery contract](https://github.com/Batestinha/rockingest/blob/main/docs/rocksuite-climb-delivery.md)
assigns Raw Fact interpretation, climb assembly and enforcement to Rockingest.
Only validated RockSuite Climbs expressed in the RockSuite Language are delivered;
Raw Facts stay in Rockingest. Rockexplorer checks and maintains those shared
records without completing or correcting their source assembly. Version 1.27.0
implements the climb envelope, atomic receipt and shared import totals. Runtime
cutover requires the coordinated consumer and database upgrades; a package build
alone is not a deployment.

Shared map, list and topo presentation for Rockdev and Rockdb. Application
adapters provide records, map transport, authentication, offline storage and
editing actions. This package has no dependency on either application's APIs or
contracts.

Use `ExplorerProvider`, `ExplorerWorkspace`, `ListView`, `MapView` and `TopoViewer`, and import
`@topomare/rockexplorer/styles.css`. `MapView` composes the map for both applications:
renderer lifecycle, place markers with node-aware selection and the overlap fan,
hits, camera handoff and viewport reporting, location, guidance, access, container
footprints, highlight, search marker, draft marker, context menu, raster tile
recovery and localized controls. An application adds only its own layers through
`onStyleReady`, `attach` and `onFrame`, consumes clicks through `onMapPoint` and
`onUnhandledClick`, and expresses one-off camera moves as `frameRequests`,
`focusRequests` and `exploreNode`. Rockdev's `PlaceMap` is such an adapter.

Selection camera moves belong to user actions. Supply `selectedId` (or
`cameraSelectionKey` for another record family) as soon as selection begins,
before loading detail. `MapView` opens a selected record immediately from
`hierarchyPlaces` when its map geometry is available. Increment `selectionRevision` for a deliberate repeat
selection; keep it unchanged when data arrives. Supply `selectionNode` from
`placeSelection` when the opening geometry is ready. A visible object keeps its
zoom and pans only to clear the detail panel once the map is at zoom 13 or closer;
picked at world or region scale (a link, the list, search) it opens at zoom 16. Container and cluster opening never
zooms out. Geometry enrichment, style reloads and panel/viewport resizing do not
repeat a completed move. Manual navigation and newer camera actions cancel a
pending selection. Explicit overview, access framing and closing may zoom out.
Container footprints open two quarter-zoom steps before the last step where the
entire footprint fits; closing uses the preceding step. A sector's Approach tab
supplies an `accessRequest` with a new key for each click, its footprint and its
parking coordinates. Leave points undefined while loading. The shared map frames
the full sector and every parking at full fit minus two steps, once per click.

The camera regressions are `test/camera-intent.test.ts`,
`test/container-zoom.test.ts`, `test/browser/camera-intent.mjs` and the high-zoom
cluster-to-member journey in `test/browser/gym-groups.mjs`. Run the compiled
RockDev/RockDB camera journeys with `PARITY_CAMERA_ONLY=yes npm run test:applications`
after building both consumers against the same package artifact.

`map/pmtiles-protocol` is the `pmtiles://` protocol with persisted ranges and
archives read from an offline bundle file; `map/offline-bundle` reads the bundle
container (normalized USTAR, PMTiles headers, hashing in a worker);
`map/offline-bundle-store` keeps bundles in origin-private storage with resumable
range downloads; `map/offline-sources` says which sources are mounted offline.
What a bundle means and how its manifest is verified stays with the application.
`ExplorerNode` and `ExplorerState` are the application-independent UI boundary.
Search text narrows the list and the results panel only; the map keeps every place
in view (`useExplorerMapItems` takes the map's filters, never the query).
`map/offline-area` and `OfflineAreaPanel` are the workflow for saving a map area
offline: tile planning per source and detail level, size and storage checks, the
download run with integrity checks and resume, and the panel that offers the choices
and lists saved areas; an application supplies its sources, extra assets and the
store that keeps the bytes. Guidebook PDFs stay application-specific.
`map/offline-key` is the offline store key policy both applications follow: a
non-extractable browser key opens saved data without a PIN, a PIN may be chosen,
and records from before the device key convert on their next PIN unlock.
Topo legends are accepted only when their document, revision and rendered-image
digest match the image being displayed.

## Development

Node 22 or newer is required. Run `npm ci`, `npm run typecheck`, `npm test`, and
`npm run build`. The shared map style preserves the Rockdev presentation while
the source adapter chooses PMTiles, authenticated tiles or downloaded assets.
Application-specific discovery and editing commands remain in their applications.

The renderer composes the first frame and explicit style replacements. Ordinary
tile, viewport and GeoJSON updates stay visible and interactive, including while
placing approach vertices. The selected basemap can become usable before optional
imagery, trails or contours. Empty vector coverage and absent raster tiles retain
their transport meaning; only display terrain neutralizes transparent nodata.
No analytical elevation, source evidence or training assets are modified.
The browser suite covers delayed tiles, coordinate input, pan updates, style
replacement, failed requests and cleanup.

## Workspace boundary

`ExplorerWorkspace` owns the full map/list surface and common toolbar. Both apps
use `MapControls`, `MapToolbar`, `MapLayers`, `MapLegend`, `WorkspacePanel`,
`ExplorerPanelHost`, `NavigationPanel`, `DistanceMeasurePanel`, `CoordinateDetailsPanel`, geographic
results and the same place symbols. Shared modules own 2D presentation, hierarchy
expansion and camera framing, container footprints, parking/approach and hit
highlights, inline list pagination, panel detents and history, location, navigation
guidance, offline search and the
verified offline route worker lifecycle. English and Portuguese interface copy
is shared, with app translations allowed through `ExplorerProvider`.

Adapters provide authorized records, tile URLs, geographic inspection providers,
route transport and saved asset access. `map/navigation-provider` owns the routing
policy: online first while connected, verified downloaded data after a transport
failure, authorization and request errors reported as they are, bounded answers and
one route at a time. An application contributes only its authenticated route call
(`RouteTransportError` carries the HTTP status) and its navigation store.
`map/offline-navigation-worker` serves saved assets inside the application's routing
worker, and `map/ferrostar-loader` instantiates the guidance runtime from the
application-resolved asset URL.
`NavigationView` is the turn-by-turn view: the next maneuver and the one after it,
progress, Recenter, Overview, voice and Stop. `useRouteTool` reports `navigating` and
`immersive`; the application mounts the view beside `NavigationPanel`, passes
`allowPitch` and `navigationMode` to its map, and sets `navigating` on
`ExplorerWorkspace` so phones hide the chrome around guidance. The follow camera
(`map/navigation-camera`) keeps the snapped puck in the lower third, heading-up and
pitched for precise fixes, north-up and flat for coarse ones. Rockdev adds its 3D and editing tools as
extensions. RockDB has only the 2D tools and its approved catalog records. Common
components never request either app's APIs directly. A map request failure must
leave the list usable, and sparse/empty tiles do not become global map failures.

The application qualification runs both production builds with synthetic HTTP
contracts in Chromium and Firefox, at desktop and phone sizes. Build sibling
`../rockdev` and `../rockdb` checkouts with the same package first, then run
`PARITY_ENGINES=both npm run test:applications`. `CHROMIUM_PATH` and
`PLAYWRIGHT_BROWSERS_PATH` select locally installed browsers; no live accounts
are used. The suite records screenshots and verifies common tools, complete
map transitions, route previews, inspection, search and view switching. Outputs
go to `PARITY_EVIDENCE` (default `../evidence/browser`).

## Releases

The repository is private. GitHub Packages scopes packages to their account
owner, so the registry name is `@batestinha/rockexplorer`; applications install it
under the established import name `@topomare/rockexplorer`.

Each version is also retained as an immutable npm tarball and SHA-256 manifest
on its GitHub release. Both applications vendor that identical release artifact
and pin its npm integrity in their lockfiles. This allows existing isolated
container builds without registry credentials or a source checkout dependency.
`vendor/rockexplorer/release.json` records the upstream commit, version and hash.
Never edit an installed artifact or maintain application-specific copies of the
shared components. Release a new version and update both consumer pins together.

The map artwork, presentation rules and Maki symbol data were extracted from
Rockdev. Existing source attribution and symbol licensing comments are retained.

Consumers load `@topomare/rockexplorer/styles.css` and `maplibre-gl/dist/maplibre-gl.css` once at their application boundary.

Thematic layers use `ThematicLayersPanel`, `RockTypeTree` and the native vector
renderer in `map/native-thematic-layers`. Adapters provide published layer metadata
and authenticated tile URLs. Land legends, rock patterns, authored trail display,
parking markers and read-only `CharacteristicTags` share one presentation.
`TopoViewer.onProblem` connects numbered legends to each app's problem details.
Map-health notices track only visible layers and tiles in the current camera.

## Regression reference

Both applications use RockDev `eebd40cdc7ca9e326c49b50f2b524d06b494b64a`
as the presentation and behavior reference, before the workspace expansion.
Explicit defect corrections take precedence: unselected search-area footprints
remain hidden and tile loading must never swallow editing clicks or flash a cover.
Common CSS uses isolated explorer classes to prevent application styles from
changing the shared list, panel, markers or mobile controls.

Set `ROCKDEV_REFERENCE_BUILD` to that commit's production `dist` to capture the
reference alongside both production applications in the qualification run.

`PlaceSections`, `PlaceBreadcrumb`, `PlaceChildList`, `MediaGroups`, `TopoCard`
and `ProblemDetails` own the inspector's read presentation. Applications supply
records, authorized media and optional authoring actions. `TopoCard` uses the
available container width, including a narrow panel on a wide monitor.
`map/container-footprints` and `map/access-visibility` apply the marker hierarchy
to boundaries and sector access. Zooming past the existing region, area and sector
thresholds reveals their polygons; an opened sector also reveals its linked parking
and approaches. Explicit browsing keeps its selected branch open. Search-area
polygons still require selection. Adapters translate stable ownership identities;
proximity and publication roots never establish ownership. `useContainerAccess`
limits requests to two at a time, aborts collapsed sectors and retains a bounded
session cache. Approach lines use contrasting outlines and shared hover layers;
hover updates filters without rebuilding geometry or requesting data.
The applications fixture covers multiple topos, long problem text, panel overflow,
mobile detents, and opening/closing access by selection and zoom in both apps.

Containers open automatically at the shared footprint-fit threshold, accounting
for viewport dimensions and bearing. Point-only records retain their bounded
fallback. Explicit selection still identifies a branch. Generic `PLACE` records remain evidence and
hierarchy context but emit no map pins or boundaries. Parking and the three
approach symbols belong under Sector in the shared legend.

Access descriptions do not require geometry: the owner projects unlocated
parking and untraced approach directions separately from editable mapped paths.
Source duration and distance estimates remain distinct from calculated length.
Generic source places explicitly identified as parking become `PARKING` under
their existing identity; a sector's parking reference never changes its kind.


## Shared geographic service

`services/geography-api` owns published geography, search, map appearance,
coordinate inspection, navigation and public source processing. It has its own
PostGIS schema and artifact directories. Both application APIs use the same
versioned `@topomare/geography-client` artifact after their Platform authorization.
Browser code never receives the private provider credential.

`npm run build:geography` builds the backend and land worker;
`npm run typecheck:processing` checks the retained data processors.
`GEOGRAPHY_TEST_DATABASE_URL=... npm run test:geography` includes fresh isolated
PostGIS databases, which the tests remove by their recorded names.

Initial handoff uses the producer's `export-geography-publication.ts` and the
owned operator's `import` command. Checksummed CSV chunks, published IDs,
revisions, original numbers, rights and attribution cross this boundary. The
consumer receives no producer database credential. Retain source publications
and the signed release receipt for rollback. Activate only after all listed
artifacts have been retained and verified in the new namespace.

The core Compose profile exposes an internal HTTPS provider and a loopback-only
health port. The database, provider credentials, cache, archives and processing
root belong to Rockexplorer. The operator image runs bounded source acquisition,
overlay derivation and dataset refresh under the host's storage and work leases.
Climbing authoring, media and private discovery state stay in their owning apps.
