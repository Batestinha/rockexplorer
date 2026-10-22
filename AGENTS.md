# Rockexplorer

This repository owns the shared map, list, navigation and topo presentation used
by Rockdev and Rockdb. Application adapters own data access, credentials, offline
stores and editing commands. Do not import either application's contracts or APIs.

Use strict TypeScript and accessible React controls. Preserve common presentation
in this repository; expose capabilities for application-specific actions. Run
typecheck, unit tests and the browser parity fixtures before publishing a version.
Both consumers must install the same immutable release artifact and integrity.

Follow the host resource-hygiene instructions. Record and remove exact temporary
resources; retain published release artifacts.
