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
