# Private climbing owner

This runtime is separate from geography and the application databases. The API
uses its own runtime database credential. The operator alone receives the owner
credential. Neither credential is mounted into Rockdev, RockDB or Rockingest.

Build `ops/images/Dockerfile.climbing` from a clean recorded commit through the
host's guarded builder, then pin its digest in the release environment. The same
image runs the API and the one-shot operator. Provision the external volume,
private database subnet, service TLS certificate, provider CA bundle and private
configuration files before starting the `core` profile. Host secret files must
have the documented UID and mode because Compose bind mounts retain host modes.

Start only `database`, run the `operator` profile's migration command, install
the runtime role grants in `runtime-grants.sql`, and restore the checked owner-export snapshot using the
operator's `backfill` and `compare` commands. Mount the specific private snapshot
and database credential into that one-shot container; do not mount another
service's storage or database. Then start `api` and verify HTTPS readiness and
negative authentication checks before setting either application's climbing origin.

Qualify readiness and a geography calculation using the runtime role itself.
Its search path includes the protected `public` schema containing PostGIS;
`SET ROLE` on an owner connection does not test the login's search-path setting.

Human transports, read-only replicas and source producers use separate capability
hashes. Source intake also verifies Platform's original approval and fresh
producer proof. Media providers prove immutable native assets; the climbing owner
controls their association and visibility. Enabling the origin in an application
is an authority change and requires the editor, viewer, offline and source paths
to be qualified against a fresh synchronized backfill first.

Retain the exact snapshot hash, source watermarks, alias comparison, image digests,
private configuration backup and activation receipt under the host release owner.
After activation, rollback must preserve core changes made since that boundary;
switching to stale legacy writers would lose those accepted changes.

For Rules 8, deploy the same reader-capable shared artifact on the owner,
RockDB Catalog and viewer, RockDev detail, browse, replica and offline
readers, and the Rockingest assembler before permitting new writes. Check both
apps show only the exact marked label and reason on record, ancestry and map
paths, and preserve independently verified drawings on different source
photographs. Retain the reader and application qualification receipts.

`CLIMBING_PENDING_SOURCE_LINES`, `CLIMBING_MARKED_CLIFF_PLACEMENT` and
`CLIMBING_MARKED_PUBLIC_REVIEW` default to `off`. Enable each separately with
`on:readers-checked:<receipt>`. The marked capabilities also require
`CLIMBING_UNVERIFIED_READINGS`. Check the effective booleans on the authenticated
`GET /v1/climbing/climb-delivery-capabilities` producer route before exercising
the corresponding producer. To stop new writes, turn the corresponding owner
gate back off and disable producer admission. Already accepted records and
exact receipt replays remain available, so keep the reader-capable images.
Resolve or withdraw accepted pending assertions through the ordinary owner
workflow before restoring an older strict reader.

Rules 9 adds only the independently scoped pending source assessment writer.
CLIMBING_PENDING_SOURCE_ASSESSMENTS defaults to off and accepts the same
on:readers-checked:<receipt> gate after the shared 2.15.0 reader, both apps,
and producer are independently qualified. The authenticated capability is
pendingSourceAssessments; older clients receive the Rules 8 shape until
explicitly enabled. Rollback disables that producer and this owner writer,
not readers of already accepted pending geography. Never replace an unknown
point or guide map with an inferred coordinate or verified absence.

`operator.js repair-source-access <mutation-uuid>` previews a bounded replay of
retained parking and approach facts. Passing the returned plan SHA-256 as the
next argument applies that exact snapshot through the owner store and change
feed. Reusing the mutation UUID returns its receipt. The repair retains record
IDs, aliases, source claims and human corrections. Deploy consumers that accept
the optional `sourceAccess` and `unmapped` fields before applying it.

`operator.js import-facilities preview|apply <private-manifest.json>` processes
explicitly reviewed public-facility entries through the owner's contribution
resolver. Preview first and retain the exact manifest hash and receipts. See
`docs/climbing-facilities.md`; no live directory scraping runs in the service.

### Reviewed guide index

The offline guide-index.mjs command accepts rocksuite.reviewed-guide-index.v1
for an explicitly reviewed initial index. It uses the owner's existing
source projection and change feed. This is a separate, intentionally partial
record set for the catalog. It never writes completion receipts for a v2
delivery. The unit is a named climb with a grade, source and resolved sector
or physical parent. Photos, line, location, access and maps remain pending.
An overview or parking point cannot locate a rock. Existing parents require
exact revision checks. No replacement, alias adoption on existing records or
incidental existing edits are allowed. A single conflicting revision aborts
the transaction. Replays check the owner change history.

Run with node --input-type=module from the packaged owner working directory
using the script on standard input, with /packet mounted read-only and
EXPECTED_MANIFEST set to the SHA-256 of draft.json. The latter binds
records.json. GUIDE_ACTION=validate checks the envelope and individual
records without credentials. GUIDE_ACTION=rehearse additionally checks the
graph and rolls the entire transaction back against the isolated QA copy.
GUIDE_ACTION=publish needs the owner connection, Platform verification
configuration and the matching queued Platform approval in authorization.json.
Only mount files from a sealed, rehearsed delivery after checking the publisher
outbox for the exact queued digest and rechecking source revisions. Never
include credentials or library content in source control.

For a private guide index under explicit Platform service delegation, mount the
reviewed command as /workspace/guide-index.mjs, the packet read-only at /packet,
the Platform verification socket directory read-only at /authority and the
trusted raw base64 Ed25519 public key at /run/secrets/guide-authority.pub.
Supply EXPECTED_MANIFEST and GUIDE_INDEX_ID independently. Run GUIDE_ACTION
verify-machine before publish-machine. The publisher uses the existing
CLIMBING_DATABASE_URL_FILE and checks a new signed challenge before commit.
Record the request and decision IDs and compare every climb and mapped parent
through the Explorer projection. Revoke the grant after use.

## Progressive exploration of search areas

`CLIMBING_PROGRESSIVE_SEARCH_AREAS` defaults to `off`: the first boulder or cliff created inside a search area closes
it, as before. With `on:readers-checked:<receipt>`:

- a boulder or cliff created or imported inside an open search area (an editor batch or a sealed Rockingest delivery
  alike) is recorded under `searchArea.exploration.discoveries` and the area stays open;
- the `SEARCH_AREA_EXPLORATION` command records searched ground, completes and reopens an area;
- at start-up, every search area that only a first find had closed is opened again
  (`progressive_search_areas_reopened` in the log). The closure is kept inside the record under
  `searchArea.exploration.reopened`. Busted, archived and completed areas are not touched, and a later start finds
  nothing to do.

Records then carry `searchArea.exploration`, which readers of rockexplorer before 2.17.0 refuse. Release RockDev,
RockDB and Rockingest with 2.17.0 first and check that each reads a search area with exploration details. Switch on
together with RockDev's `ROCKDEV_PROGRESSIVE_AREAS`, which does the same for predicted area leads.

To go back, set it to `off`: new finds close areas again and the new commands are refused. Areas already reopened
stay open and keep their recorded discoveries and searched ground; nothing is removed.


## The editor workspace and its size

RockDev reads every place, problem, roped climb and access record it may edit as one snapshot (work feed, offline
packages, approach network). Since 2.18.0 it reads it in pages:

- `GET /v1/climbing/editor/workspace/manifest` names the caller's current snapshot: `token`, `scope` (the audience it
  was made for), `revision`, the number of pages, the record counts and the total bytes.
- `GET /v1/climbing/editor/workspace/pages/<token>/<page>` is one page, about 4 MiB of records
  (`EDITOR_WORKSPACE_PAGE_BYTES`), in a fixed order: places, access, roped climbs, problems.

A snapshot's pages stay readable while they are in the response byte budget (`workspacepage` under `byKind` in the
cache statistics), so a reader halfway through is not disturbed by a newer snapshot. A token whose pages are gone, a
token made for another audience and an unknown token all answer 409 `workspace_changed`; the reader starts again
from the manifest. The shared client (`ClimbingClient.editorWorkspace`) does all of this, keeps one parsed workspace
per token for every reader in its process (two at most, ten minutes unused) and so asks an unchanged owner only for
the manifest. Before, every read fetched and parsed the whole answer on its own, about 86 MB of heap each in RockDev.

`GET /v1/climbing/editor/workspace`, the whole answer at once, remains for clients older than 2.18.0, with its bound
of 44 MiB (`EDITOR_WORKSPACE_BYTES`, 2.17.1; the client reads up to 48 MiB). The catalogue passed the earlier 30 MiB
bound on 2026-12-25 (33.9 MB) and those RockDev features answered 413 until both sides had 2.17.1. A 2.18.0 client
talking to an older owner gets 404 for the manifest and reads the whole answer instead. What still bounds the
workspace: 50,000 places and 50,000 problems per snapshot, and what RockDev can hold parsed in its heap.

