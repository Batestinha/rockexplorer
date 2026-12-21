# Shared presentation

RockExplorer renders climbing controls with the Platform Adwaita components from
`@topomare/ui`. RockDB and RockDev supply the workspace package, the application
provider, the theme selected in workspace preferences and the CSS. Import the
kit styles once, before the application styles, and include the kit source in
the Tailwind scan. The Vite plugin in `packages/ui/src/asset-notices.ts` ships
font and icon licenses alongside the web assets.

The kit is an optional peer for model-only consumers such as Rockingest's
climb assembler. These consumers use climbing and map subpaths. A web app
importing the presentation entry point must depend on the kit directly.

## Updating the kit

`packages/ui/UPSTREAM` records the Platform commit and any local changes.
Keep the three workspace copies in sync, preserving the local TypeScript
configuration and the form server-rendering tests when updating them.

Run `npm run check:ui`, `npm run typecheck`, `npm test` and
`npm run test:browser` in this repository. Check generated output with
`npm run check:ui -- dist` after building. Both web apps provide the same
command with their built asset directory as an argument.

Build one package and pin its bytes, checksum, commit and tree in all three
consumers. From the directory containing the four checkouts run
`node rockexplorer/scripts/check-rocksuite-contract.mjs rockexplorer rockdev rockdb rockingest`.
