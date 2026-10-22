# Rockexplorer

Shared map, list and topo presentation for Rockdev and Rockdb. Application
adapters provide records, map transport, authentication, offline storage and
editing actions. This package has no dependency on either application's APIs or
contracts.

Use `ExplorerProvider`, `ListView`, `MapView` and `TopoViewer`, and import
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
