// The same paths are consumed by the bitmap renderer and React. Coordinates
// are in a 24-unit square. Cut-outs keep the silhouettes distinct at 16px.
export const hierarchyArt = {
  REGION: { fill:'#164e43', path:'M1 18 7 7l2 3 4-7 5 9 2-3 3 9H1Zm9-7 3-1 3 2-3-6Z' },
  AREA: { fill:'#397538', path:'M2 5 8 8l4 6 5-9 5-2v7l-6 3-4 5-5-6-5-1Zm0 8 4 1 5 6H2Zm20-1v8h-8l4-6Z' },
  SECTOR: { fill:'#006e79', path:'M2 17 3 9l4-2v10Zm7 0V5l6-2 1 14Zm9 0-1-8 4 2 1 6ZM2 19h20v2H2Z' },
  PLACE: { fill:'#46586a', path:'M12 2a8 8 0 0 1 8 8c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 8-8Zm0 5a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z' }
} as const

export const wallSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24">
<path fill="#074e58" d="M0 0h24v24H0z"/>
<path fill="#f3fffa" d="M4 19 10 5h8l2 14H4Z"/>
<path fill="#074e58" d="m12 7 4 1-1 3-4-1Zm-2 5 3 2-3 3-2-2Zm5 1h3v3h-3Z"/></svg>`

export const terrainSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="26" viewBox="0 0 36 26">
<path fill="#455b70" d="m1 18 8-12 8 6 8-10 10 16-9 6-14-4-10 3Z"/>
<path fill="#a8bdc6" d="m4 17 5-9 6 6-4 2Zm14-3 7-10 6 10-7-4Z"/></svg>`

export const flagPath='M5 22V3m1 1q4-3 8-1t7 0l-2 5 2 5q-4 1-7 0t-8 0Z'
export const flagSvg=`<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24"><path d="${flagPath}" fill="#5555c5" stroke="white" stroke-width="3"/><path d="${flagPath}" fill="#5555c5" stroke="#262774" stroke-width="1.5"/></svg>`
