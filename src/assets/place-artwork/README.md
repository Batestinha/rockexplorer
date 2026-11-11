Climbing artwork supplied by the owner from `Escalada/icons`:

- `cliff.svg`: `cliff/cliff_illustration_vector.svg`
- `quickdraw.svg`: `quickdraw/quickdraw_editable.svg`
- `purple-camming-device.svg`: `purple_camming_device/purple_camming_device.svg`

Keep these editable vectors intact. `src/map/roped-artwork.ts` places the cliff
behind the quickdraw (sport), purple cam (trad), or both (mixed). Unknown protection
uses the plain cliff. `scripts/build-place-artwork.mjs` generates the text module
used by the DOM and canvas renderers; regenerate it after changing any vector.
