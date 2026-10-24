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
