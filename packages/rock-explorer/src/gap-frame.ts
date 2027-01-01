import type { Map as LibreMap } from 'maplibre-gl'

type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

// Keep the full stroke, including the 9px outer rings, in the fitted view.
// Only translate if a control actually overlaps it. A clear fit is final.
export function gapOffset(width: number, height: number, line: Box, controls: Box[]) {
  const margin = 13
  const left = line.left - margin, right = line.right + margin
  const top = line.top - margin, bottom = line.bottom + margin
  let best: [number, number] | undefined
  let distance = Infinity
  // The nearest clear position is either unchanged or flush with an edge.
  const xs = [0, ...controls.flatMap(c => [c.left - right, c.right - left])]
  const ys = [0, ...controls.flatMap(c => [c.top - bottom, c.bottom - top])]
  for (const x of xs) for (const y of ys) {
    if (left + x < 0 || right + x > width || top + y < 0 || bottom + y > height) continue
    const d = x * x + y * y
    if (d >= distance || controls.some(c => left + x < c.right && right + x > c.left &&
      top + y < c.bottom && bottom + y > c.top)) continue
    if (!d) return
    best = [x, y]
    distance = d
  }
  return best
}

export function clearGapRings(map: LibreMap, bounds: [number, number, number, number]) {
  const canvas = map.getCanvas(), root = canvas.closest('.rx-map')
  if (!root) return
  const origin = canvas.getBoundingClientRect()
  const controls: Box[] = []
  for (const node of root.querySelectorAll(
    '.map-navigation,.rockexplorer-tool-buttons,.rockexplorer-panel-switches > button,.workspace-location-control,.rx-area,.rockexplorer-map-message'
  )) {
    const r = node.getBoundingClientRect()
    if (r.width && r.height && getComputedStyle(node).visibility !== 'hidden')
      controls.push({ left:r.left-origin.left, right:r.right-origin.left, top:r.top-origin.top, bottom:r.bottom-origin.top })
  }
  const [west, south, east, north] = bounds
  const a = map.project([west, north]), b = map.project([east, south])
  const shift = gapOffset(origin.width, origin.height, {left:a.x, top:a.y, right:b.x, bottom:b.y}, controls)
  if (shift) map.panBy([-shift[0], -shift[1]], {duration:0})
}
