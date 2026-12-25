# RockDB single-entry owner service

Run owner.mjs at /workspace/reader-owner.mjs in the matching climbing API
image. Render the .service.in template with the deployment's absolute delivery and
secret directories, owner UID and GID, AppArmor profile, cgroup slice,
database and provider networks, Platform origin, approved index SHA-256
and immutable owner image reference. Keep the rendered unit on the host.
Keep this pin aligned with the catalog service and database migrations.
The owner alone uses the climbing database and service authentication.
The channel directory belongs to the owner uid and the Rockingest group
with mode 2750. The socket is 0660. No TCP listener is exposed.

The owner checks the exact Platform reviewer grant twice. It uses the same
ClimbingStore as the reviewed guide import, including its write lock and
atomic projection. An existing indexed climb retains its identity and
context. For a new climb the source hint remains text. Missing details
stay pending. The database change sequence and mutation ID identify
the receipt. Catalog caches may take up to two minutes to refresh.

For isolated testing use a disposable PostGIS database with owner migrations
1 through 26, no network and its Unix socket mounted at /var/run/postgresql.
Concatenate owner.mjs and fixture.mjs and run with node --input-type=module
in the owner workspace. The test uses synthetic contributions and a stub
approval service. Never run this fixture against the live database.
