// Keep the ridge, a single sunlit plane and the undercut readable at list size.
export const boulderSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="26" viewBox="0 0 36 26">
<path fill="#243342" d="M0 17 7 9 23 1 32 2 36 9 31 22 25 25 4 25Z"/>
<path fill="#667d8c" d="M2 17 10 11 28 6 22 19 5 23Z"/>
<path fill="#c7d7db" d="M2 17 8 10 23 2 31 3 28 7 11 12Z"/>
<path fill="#415566" d="M30 7 32 4 34 9 29 20 24 22Z"/></svg>`

// The ledge and vertical split distinguish this face from the low boulder.
export const cliffLayers = [
  ['#b9e5ed','M0 0h40v40H0z'],
  ['#733d2c','M9 40 15 25 13 13 22 8 40 7V40Z'],
  ['#ffcd84','M16 14 23 10 39 9 34 12 24 15 18 27Z'],
  ['#d77b43','M18 27 24 15 28 14 25 23 27 27 22 40H11ZM31 15 40 10V40H27L31 27 29 22Z'],
  ['#255342','M18 9 22 1 26 9Z']
] as const
export const cliffSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
<title>Simplified cliff landscape</title>
${cliffLayers.map(([fill,d])=>`<path fill="${fill}" d="${d}"/>`).join('\n')}</svg>`

// On a rock with a mix the discipline ring itself is the frame. Both
// renderers draw at native scale and keep the lifecycle badge outside the ring.
export const rockFace = {
  radius: 16,
  background: '#f6f5eb',
  boulder: {x: 6, y: 9.9, width: 28, height: 20.2},
  disc: {x: 4, y: 4, width: 32, height: 32},
  ring: {radius: 17.45, width: 3.1}
} as const

export function hasDiscArtwork(key:string) {
  return key==='CLIMBING_FACILITY'||key.startsWith('GYM_')||key==='BOULDER'||key==='CLIFF'||key==='SPORT_ROUTE'||key==='TRAD_ROUTE'||key==='MIXED_ROUTE'
}
