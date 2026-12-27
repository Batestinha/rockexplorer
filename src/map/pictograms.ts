// Both renderers clip the same 40-unit landscapes to the circular face.
// Peaks, a winding valley and a line of towers distinguish the three scales.
type Scene = {sky:string; layers:readonly (readonly [string,string])[]}
export const hierarchyArt = {
  REGION: {sky:'#315479',layers:[
    ['#91bed3','M0 26 11 13 22 27 30 14 40 27V40H0Z'],
    ['#effbff','M4 32 19 7 34 32Z'],
    ['#a4d3e2','M19 7 34 32 22 29Z'],
    ['#1a374e','M2 32 13 17 16 21 20 16 23 22 27 20 37 32V40H2Z'],
    ['#41728a','M0 24 16 28 40 23V40H0Z']
  ]},
  AREA: {sky:'#c2e9ee',layers:[
    ['#548c57','M0 9Q13 10 24 22L40 17V40H0Z'],
    ['#9dc952','M0 29Q19 11 40 12V40H0Z'],
    ['#216249','M0 16Q12 17 21 24Q29 19 40 19V40H0Z'],
    ['#82e5ee','M17 19Q35 21 22 26Q13 29 30 32L18 39Q4 30 18 25Q29 22 17 19Z']
  ]},
  SECTOR: {sky:'#ffe2a1',layers:[
    ['#763e30','M0 31 5 18 12 16 12 30 14 11 22 8 24 14 23 30 26 17 32 15 37 32V40H0Z'],
    ['#e68b43','M5 18 10 17 8 30 3 30ZM14 11 20 9 18 29 12 32ZM26 17 30 16 28 31 24 31Z'],
    ['#3b3532','M0 26 10 29 21 26 32 28 40 23V40H0Z']
  ]},
  PLACE: {sky:'#46586a',layers:[
    ['#fff','M20 9a8 8 0 0 1 8 8c0 5-8 13-8 13s-8-8-8-13a8 8 0 0 1 8-8Zm0 5a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z']
  ]}
} as const satisfies Record<string,Scene>

export const wallColor='#083e49'
export const wallSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
<path fill="${wallColor}" d="M0 0H40V40H0Z"/>
<path fill="#146475" d="M0 0H28L16 23 0 32Z"/>
<path fill="#218392" d="M28 0H40V21L16 23Z"/>
<path fill="#ffdb61" d="M7 12Q8 9 17 8L20 12 15 17 8 16Z"/>
<path fill="#ff8259" d="M23 15 29 11 35 17 31 22 24 21Z"/>
<path fill="#effcf2" d="M11 27 17 21 23 25 21 30 14 32Z"/></svg>`

// Leads use the same amber diamond as their count capsule. The center
// identifies the target even when it occupies only a few pixels.
export const leadPalette={edge:'#774610',fill:'#ffca54',ink:'#402b19',accent:'#e8930c'} as const
const leadPaths={
  MACHINE_BOULDER:'M8 22 13 15 22 12 29 15 31 20 26 26H11Z M12 21 17 16 24 15 19 18Z',
  MACHINE_CLIFF:'M9 29 14 21 13 14 21 10 29 11 28 27 22 30H9Z M16 16 21 13 26 13 21 16 17 24Z',
  COMPLEX_CLUSTER:'M13 16 16 10 22 9 26 16Z M7 24 10 19 17 18 20 25H9Z M20 18 27 18 31 24 23 26Z',
  ROCKFALL_RECEIVING:'M8 26 25 15 29 26Z M10 17 13 13 17 16 14 19Z M18 10 23 9 23 13 19 14Z',
  EXPOSED_BEDROCK:'M7 22 16 12H21L12 22Z M14 23 23 12 27 15 20 23Z M22 23 29 16 32 23Z M11 25H27V28H14Z',
  UNCLASSIFIED:'M7 23 15 13 19 17 24 10 32 23 25 26 16 24 11 26Z M19 21 24 15 27 21 24 19Z'
} as const
export function leadSvg(key:keyof typeof leadPaths) {
  const shape='M17 3Q20 0 23 3L37 17Q40 20 37 23L23 37Q20 40 17 37L3 23Q0 20 3 17Z'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
    <path d="${shape}" stroke="white" stroke-width="3"/>
    <path d="${shape}" fill="${leadPalette.fill}" stroke="${leadPalette.edge}" stroke-width="1.7"/>
    <path d="${leadPaths[key]}" fill="${leadPalette.ink}" fill-rule="evenodd"/>
  </svg>`
}

export const flagPath='M5 22V3m1 1q4-3 8-1t7 0l-2 5 2 5q-4 1-7 0t-8 0Z'
export const flagSvg=`<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24"><path d="${flagPath}" fill="#5555c5" stroke="white" stroke-width="3"/><path d="${flagPath}" fill="#5555c5" stroke="#262774" stroke-width="1.5"/></svg>`
