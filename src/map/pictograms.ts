// SVG and canvas render the same shapes in a 40-unit square.
type Layer = readonly [color:string,path:string]
type Pictogram = {background:string;layers:readonly Layer[]}
// Only detailed pins carry a stage badge. Leave its lower corner clear.
export const badgedInitial = {offsetX:0.9,offsetY:1.1,scale:0.82,badgeClearance:2} as const

// Outlined R, A and S keep their weight and spacing independent of system fonts.
export const hierarchyArt = {
  REGION: {background:'#213f59',layers:[
    ['white','M13 10H21Q28 10 28 16Q28 20 24 22L29 30H23L19 23H18V30H13Z M18 14V19H20Q23 19 23 16Q23 14 20 14Z']
  ]},
  AREA: {background:'#145747',layers:[
    ['white','M9 30 16.8 10H23L31 30H25.4L24 26H16L14.6 30Z M17.2 22H22.8L20 14Z']
  ]},
  SECTOR: {background:'#844029',layers:[
    ['white','M27 12 25 16C19 12 13 16 20 18Q29 19 28 25Q27 34 11 29L13 24C20 29 28 24 19 22Q9 20 13 13Q17 7 27 12Z']
  ]},
  PLACE: {background:'#46586a',layers:[
    ['#fff','M20 9a8 8 0 0 1 8 8c0 5-8 13-8 13s-8-8-8-13a8 8 0 0 1 8-8Zm0 5a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z']
  ]}
} as const satisfies Record<string,Pictogram>

// Simplified from the supplied climbing_pattern_editable.svg. Keep the
// curved profiles, dark shadows and bolt holes legible in a small circle.
const holds = [
  ['#ffe02b','M6 10Q4 6 10 7Q14 8 18 5C23 3 19 13 16 17Q14 20 12 16Z',14,11],
  ['#ff498c','M23 20 33 10Q36 7 35 14L36 20Q32 20 31 25Q27 23 23 23Q20 23 23 20Z',30,18],
  ['#08a5ff','M6 29Q4 27 14 23C20 20 22 34 17 35Q12 35 6 29Z',15,29]
] as const

// Gym groups use the same paths even before the SVG image cache is ready.
export const wallLayers:readonly Layer[]=[
  ['#004e65','M0 0H40V40H0Z'],
  ['#002e40','M7 11 21 7Q17 24 13 18Z M23 24 35 13 37 22Q33 22 32 27Z M7 30 19 25Q25 46 7 30Z'],
  ...holds.flatMap(([color,path,x,y]):Layer[]=>[
    [color,path],
    ['#103447',`M${x-1.6} ${y}a1.6 1.6 0 1 0 3.2 0 1.6 1.6 0 1 0-3.2 0Z`]
  ]),
  ['#fff7','M7 9Q7 7 10 8Q14 9 18 7Q15 11 7 9Z M24 20 34 10 31 15Z M8 28 15 24Q18 24 8 28Z']
]
export const wallSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
${wallLayers.map(([color,path])=>`<path fill="${color}" d="${path}"/>`).join('')}</svg>`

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
