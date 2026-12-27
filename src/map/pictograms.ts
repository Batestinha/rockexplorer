// SVG and canvas render the same shapes in a 40-unit square.
type Layer = readonly [color:string,path:string]
type Pictogram = {background:string;layers:readonly Layer[]}
export const hierarchyArt = {
  REGION: {background:'#213f59',layers:[
    ['#fff','M9 13 16 10V27L9 30ZM24 13 31 10V27L24 30Z'],
    ['#8cd5df','M16 10 24 13V30L16 27Z']
  ]},
  AREA: {background:'#145747',layers:[
    ['#66c999','M11 16 24 11 29 23 14 29Z'],
    ['#fff','M9 15 25 9 31 24 13 31Z M13 17 23 13 27 22 15 27Z'],
    ['#fff','M8 16a3 3 0 1 0 6 0 3 3 0 1 0-6 0Z M21 11a3 3 0 1 0 6 0 3 3 0 1 0-6 0Z M26 23a3 3 0 1 0 6 0 3 3 0 1 0-6 0Z M11 29a3 3 0 1 0 6 0 3 3 0 1 0-6 0Z']
  ]},
  SECTOR: {background:'#844029',layers:[
    ['#fff','M13 10H16.5V31H13Z'],
    ['#ffda80','M16 11Q20 9 24 11T31 11L28 16 31 21Q27 23 23 21T16 21Z']
  ]},
  PLACE: {background:'#46586a',layers:[
    ['#fff','M20 9a8 8 0 0 1 8 8c0 5-8 13-8 13s-8-8-8-13a8 8 0 0 1 8-8Zm0 5a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z']
  ]}
} as const satisfies Record<string,Pictogram>

// Simplified from the supplied climbing_pattern_editable.svg. Keep the
// curved profiles, dark shadows and bolt holes legible in a small circle.
const holds = [
  ['#ffe02b','M6 9Q6 6 10 7Q15 9 19 6C23 5 20 13 17 18Q15 21 13 17Z',15,12],
  ['#ff498c','M21 18 31 7Q35 4 33 11L34 16Q30 16 29 21Q26 19 22 20Q19 20 21 18Z',28,15],
  ['#08a5ff','M1 22Q2 20 8 17C13 14 13 25 10 26Q8 27 2 24Z',8,22],
  ['#a0d354','M21 25Q29 20 35 21Q40 24 35 28Q33 30 22 27Q19 26 21 25Z',31,25],
  ['#ff6c14','M9 32 14 25Q15 22 18 25Q20 28 25 29Q20 32 18 38Z',17,30],
  ['#b2b1d1','M21 36Q24 31 29 31L37 29Q33 39 22 39Z',28,34]
] as const

// Gym groups use the same paths even before the SVG image cache is ready.
export const wallLayers:readonly Layer[]=[
  ['#004e65','M0 0H40V40H0Z'],
  ['#002e40','M7 11 22 8Q18 28 13 19Z M22 20 34 10 35 18Q31 18 30 23Z M3 25 12 20Q15 33 3 25Z M22 27 37 23Q39 34 22 27Z M10 32 23 30 18 40Z'],
  ...holds.flatMap(([color,path,x,y]):Layer[]=>[
    [color,path],
    ['#103447',`M${x-1.25} ${y}a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0Z`]
  ]),
  ['#fff7','M8 9Q9 7 11 8Q15 10 18 8Q15 11 8 9Z M22 18 31 9 29 13Z M3 22 9 18Q11 19 3 22Z M23 25 32 22Q33 23 23 25Z M11 31 15 25 15 27Z']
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
