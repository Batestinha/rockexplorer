# Explorer performance boundaries

The shared renderer keeps one display-terrain decoder worker per page, leased by
active renderers. It admits eight queued PNGs plus one running job, rejects inputs
above 2 MiB, and keeps at most 32 MiB of decoded RGBA. It copies archive buffers
before transferring them. Cancelled consumers never receive a bitmap. Last-owner
teardown terminates the worker and clears queued data. Display decoding preserves
pixels; analytical terrain and LiDAR inputs are outside this package.

Immutable GeoJSON references avoid redundant worker updates. Callers must replace
an object when its geometry or properties change. Do not mutate data after passing
it to a map source.

Offline shell manifests distinguish the static entrypoint closure from optional
workflows. Registration waits for a useful map (or a bounded fallback for list and
login pages). Optional preparation downloads at most two public assets together
and pauses briefly during input. Explicit offline preparation waits for all assets
and reports failure if any are unavailable. Older content-addressed public assets
remain usable by open or saved work; old HTML and protected records never cross
release caches.

`rockexplorer:renderer-created`, `rockexplorer:first-useful-map`, and
`rockexplorer:selected-layers-ready` are passive performance marks. They do not
change layer selection, resolution, device pixel ratio or geometry while moving.
Application-specific editors may be lazy mounted, but visited editors and paid 3D
sessions must retain their state when hidden.

Qualification uses real compiled consumers for map/list, panels, container
boundaries, parking, navigation and topo layouts. Startup timing uses separate
fresh and warm browser contexts, with profiling outside the measured interval.
