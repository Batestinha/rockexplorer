# Rockexplorer

Shared map, list and topo presentation for Rockdev and Rockdb. Application
adapters provide records, map transport, authentication, offline storage and
editing actions. This package has no dependency on either application's APIs or
contracts.

Use `ExplorerProvider`, `ExplorerWorkspace`, `ListView`, `MapView` and `TopoViewer`, and import
`@topomare/rockexplorer/styles.css`. Rockdev attaches its development tools through
the same `useMapRenderer` lifecycle and shared map style/layer modules.
`ExplorerNode` and `ExplorerState` are the application-independent UI boundary.
Topo legends are accepted only when their document, revision and rendered-image
digest match the image being displayed.

## Development

Node 22 or newer is required. Run `npm ci`, `npm run typecheck`, `npm test`, and
`npm run build`. The shared map style preserves the Rockdev presentation while
the source adapter chooses PMTiles, authenticated tiles or downloaded assets.
Application-specific discovery and editing commands remain in their applications.

The renderer presents complete map views. While sources load, it retains the
previous completed frame and follows flat-map pan, zoom and rotation. New views
appear after rendering settles; hidden layers do not block them. Delayed loads
keep the previous frame and offer Retry. Stale-frame clicks are suppressed.
The browser suite covers delayed vector/DEM tiles, patterns, failed requests,
layer toggles, style replacement and cleanup.

## Workspace boundary

`ExplorerWorkspace` owns the full map/list surface and common toolbar. Both apps
use `MapControls`, `MapToolbar`, `MapLayers`, `MapLegend`, `WorkspacePanel`,
`NavigationPanel`, `DistanceMeasurePanel`, `CoordinateDetailsPanel`, geographic
results and the same place symbols. Shared modules own 2D presentation, hierarchy
expansion, hit selection, location, navigation guidance, offline search and the
verified offline route worker lifecycle. English and Portuguese interface copy
is shared, with app translations allowed through `ExplorerProvider`.

Adapters provide authorized records, tile URLs, geographic inspection providers,
route transport and saved asset access. Rockdev adds its 3D and editing tools as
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
