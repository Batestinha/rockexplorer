# Private geographic service

Rockexplorer owns the geographic database, retained datasets and refresh work.
Rockdev and Rockdb call its private HTTPS provider through separate capabilities;
Platform continues to authorize people in each application. There is no new public
hostname, browser login or application database connection.

The frontend package is released independently. Backend wire identifiers inherited
from published Rockdev editions remain readable, including pinned offline packs.

## Deployment and initial handoff

Build the API, operator and navigation targets in `ops/images/Dockerfile` using
immutable Node, PostgreSQL 17 tools, GIS and native navigation image digests.
The operator removes application source from its GIS foundation before installing
Rockexplorer's workspace. API/worker UID 62014 has its own database roles, TLS key,
provider capability hashes and geographic data namespace. Database storage uses
the PostgreSQL image's UID 999.

Platform's optional `rockexplorer` service has a loopback health port and joins the
existing private provider network. Its volume contract retains database state,
geographic files, bounded cache and work directories. The geography volume lives
on the declared hot filesystem; it is not an application volume mount.

1. Export the existing published geographic state with Rockdev's
   `scripts/export-geography-publication.ts`. It runs with a producer-owned
   database capability and emits the versioned publication and hash-addressed CSV
   parts from one repeatable-read snapshot.
2. Transfer the exact listed immutable files into Rockexplorer's owned roots,
   preserving their paths, checksums, sizes, identifiers, rights and attribution.
   The original copies remain available for existing packs and rollback.
3. With the new service's owner database capability, run the operator's `migrate`,
   `import <absolute publication directory>` and `roles <private role definitions>`
   actions. The importer verifies all bytes before activating the configuration;
   publication identity reuse or altered history is rejected.
4. Use `quota-handoff <private JSON file>` before and after changing consumers.
   The `topomare.geography-quota-handoff.v1` packet contains a UUID, producer,
   observation time and provider/day/request counts. Imports add only usage beyond
   that producer's last watermark, so retries and delayed packets preserve live
   consumption. The upstream provider credential moves with the service.
5. Verify the private health, source revisions, appearance, map assets, search,
   inspection, routing and offline capabilities before changing both consumers.
   Each app has its own bearer token; its CA bundle retains prior producer trust.
   Rockdb has no geographic archive, profile or upstream API-key runtime mount.

The API restarts after a configuration activation so no request mixes catalogs.
Rockdev detects a changed catalog and gracefully recreates its frozen catalog
services; a temporary provider outage leaves its existing catalog intact.

## Refresh and publication

Platform's background dispatcher runs `source-worker` only when its private
read-only pending-work probe reports eligible public source jobs. Acquisition
uses fenced leases and staged pages. Permission or revision changes prevent a
partial acquisition from replacing the last complete source edition.

Platform's `install-rockexplorer-dataset-refresh.mjs` installs the separate,
guarded geographic refresh timer. It runs Rockexplorer's own dataset scripts and
worker credential, admits memory and disk growth, and records exact resources.
Public source geometry, land/cadastre, geology, map archives, search snapshots and
native/offline navigation artifacts are prepared and published under this service.
Large land and overlay stages use that admitted timer rather than the short
interactive background-job quantum. Native graph changes create signed service
releases. Data/configuration pointer changes and their rollback are bound to the
same publication, with a retained recovery journal.

Rockdev's climbing editing, scan analysis, authored paths and historical analytical
input snapshots remain application state. Its retired imagery publication receipts
are immutable producer inputs to the initial geographic handoff. No Rockdev code
or mutable data mount is required by the geographic runtime.

## Dataset catalogue

The catalogue holds the regions of this installation and the datasets registered
in them. Its uploaded sources live in `catalogue/uploads` inside the geographic
data volume, the one part of that volume the service mounts writable. The
operator's `migrate` creates that directory together with the catalogue schema,
so **`migrate` runs from a release before that release's service starts**: on a
new installation as part of the first start, on an existing one from the staged
release directory before it is activated (the schema is additive; the running
service is not affected). The service does not start while the directory is
missing. It serves `catalogue.*` operations to callers holding
`datasets.manage`, reads sources one at a time in child processes bounded to
its own memory limit, and answers `catalogue_unavailable` when
`ROCKEXPLORER_CATALOGUE_UPLOAD_ROOT=` (empty) is set in the runtime
environment.

Regions are installed from their configuration files (`data/regions/`) through
Rockdev's Administration. Installing Portugal registers the existing DGT, LNEG,
EspeleoPT and OSM integrations as providers and changes none of their data.

Uploaded sources that became part of an edition are retained files. They are
listed in the artifact inventory as `CATALOGUE_SOURCE` and are captured and
verified by recovery like every other retained artifact; restoring a capture
that lists them needs `ROCKEXPLORER_CATALOGUE_UPLOAD_ROOT`.

To offer a directory of data that is already on the host, bind it read-only
into the `api` service and name it in `catalogue/mounts.json` inside the
geographic data volume, for example `{"lidar":"/datasets/lidar"}`. Only names in
that file can be registered, files are read where they are, and a path can never
leave its mount. Without the file no directory is offered.

## Recovery

`operator.js capture <new absolute directory>` exports the owned schema and a
hash-bound artifact inventory using the same PostgreSQL snapshot. Capture that
manifest, dump, inventory and every inventory file through Platform's retained
recovery storage, together with the signed service release and independent secret
bundle. Cache files can be regenerated; completed editions and retained source
artifacts cannot be removed while referenced by recovery or publication receipts.

`operator.js restore <absolute capture directory>` verifies the capture and every
listed file under the new owned roots, then restores into a fresh database. It
refuses to overwrite an existing geographic schema and verifies the restored
active configuration. Run `roles` afterwards to provision new runtime credentials.
The matching PostgreSQL 17 backup tools are included in the operator image.

Database captures, editions, published artifacts and recovery receipts are durable
service resources. Temporary builders, classifier databases, containers and exact
attempt directories are recorded and removed after their consumers finish.

### Additional walking coverage

Provision a read-only `walking` directory in the geography volume before starting
navigation. Leave `ROCKEXPLORER_WALKING_REGION_SHA256` empty for the national
graph alone. To enable one regional dataset, publish its immutable directory
under `walking/<sha256 of region.json>` before setting this pin for both services.
Include region.json, approach-network/<releaseId>/ and graph/{binding.json,
config.json,tiles.json,tiles/}. The descriptor binds the coverage polygon, OSM
snapshot, manifest and graph binding. The binding pins the original Valhalla
configuration and tile digest inventory. The supervisor checks these before
starting the additional internal listener. Port 8002 remains national and 8003
is private to the additional pedestrian graph. No host port is added.

Roll out Geography before the climbing owner. Test the owner evidence endpoint
in each region. Mixed-region walks, missing data and stale proof bindings must
fail closed. Retain the old dataset until the last reference and rollback expire.
Roll back the climbing owner before rolling back Geography.
