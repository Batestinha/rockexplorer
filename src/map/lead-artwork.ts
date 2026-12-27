import type {AreaArtwork} from './presentation-types.js'
import {OPPORTUNITY_SCALE} from './marker-sizes.js'

// The editable originals live in assets/place-artwork. At marker size we keep
// the slope, planes and negative spaces that distinguish each landform.
export type LeadArtwork='LEAD'|'MACHINE_BOULDER'|'MACHINE_CLIFF'|AreaArtwork
type Face={outline:string;planes:readonly (readonly [string,string])[];label:string}
export const leadPalette={edge:'#563514',fill:'#ffbf31',ink:'#402b19',accent:'#e8930c'} as const
const shadow='#30363a',stone='#776f63',sun='#e9dcc0',mid='#a69d87'
export const leadArt={
  LEAD:{
    label:'Lead',
    outline:'M7 13C7 6 13 3 20 3C28 3 33 7 33 13C33 18 30 20 26 22Q23 23.5 23 26H15C15 21 17 19 21 17Q25 15 25 13C25 9 16 8 15 14Z M23.4 33.2a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 1 1 8.4 0Z',
    planes:[]
  },
  MACHINE_BOULDER:{
    label:'Boulder lead',
    outline:'M3 26 9 16 18 13 27 7 35 9 37 16 30 28 24 33 6 33Z',
    planes:[
      [stone,'M4 26 10 17 19 14 27 8 34 10 27 18 20 31 7 32Z'],
      [sun,'M5 25 10 17 19 14 27 8 34 10 25 14 20 18 12 20Z'],
      [mid,'M7 28 13 22 23 18 16 30 8 31Z'],
      ['#545249','M29 17 34 11 36 16 29 27 23 31Z']
    ]
  },
  MACHINE_CLIFF:{
    label:'Cliff lead',
    outline:'M4 36 11 32 12 20 7 15 7 11 20 12 23 8 21 8 26 2 31 8 29 8 33 13 35 14V36Z',
    planes:[
      ['#723523','M5 35 12 32 13 19 8 15V12L34 14V35Z'],
      ['#df7d41','M8 35 14 31 14 23 11 17 22 19 20 31 17 35Z M21 35 25 25 24 20 34 17V35Z'],
      ['#ffd590','M8 13 34 15 28 19 19 18 12 16Z M14 18 20 20 18 26 15 31 16 25Z M26 20 32 18 29 23 29 29 24 34Z'],
      ['#1b4837','M8 12 24 13V12H21L25 7H23L26 3 29 7H27L31 12H28V14L34 14V16L13 14Z']
    ]
  },
  COMPLEX_CLUSTER:{
    label:'Rock cluster',
    outline:'M3 29 4 19 10 14 14 17 17 9 23 6 29 15 28 20 33 18 37 24 36 31 26 34 15 32 8 33Z',
    planes:[
      [stone,'M15 17 18 10 23 7 28 15 26 21 18 23Z M4 28 5 20 10 15 16 22 12 30 9 32Z M24 26 33 19 36 25 35 30 28 32Z'],
      [sun,'M15 17 18 10 23 7 26 13 21 12Z M5 20 10 15 14 21 9 20 5 25Z M24 26 33 19 35 24 30 24Z'],
      [mid,'M14 30 18 24 24 23 27 30 20 32Z M16 17 21 13 19 22Z'],
      [sun,'M15 29 18 24 24 23 21 26Z']
    ]
  },
  ROCKFALL_RECEIVING:{
    label:'Rockfall receiving area',
    outline:'M15 36Q28 22 28 7H34V36Z M14 7 20 5 23 11 17 15 13 12Z M4 21 10 17 15 23 11 29 4 27Z',
    planes:[
      [stone,'M17 35Q29 22 29 8H33V32L30 35Z M15 8 20 6 22 11 17 14 14 11Z M5 22 10 18 14 23 10 28 5 26Z'],
      [sun,'M17 35Q29 22 29 8H33Q30 24 21 35Z M14 10 15 8 20 6 21 9 17 11Z M5 22 10 18 13 22 9 24Z'],
      [mid,'M25 35 33 23 31 31 29 35Z']
    ]
  },
  EXPOSED_BEDROCK:{
    label:'Exposed bedrock',
    outline:'M3 22 12 18 12 13 23 9 35 12 35 20 37 22 37 29 25 33 3 28Z',
    planes:[
      [stone,'M4 23 25 27 36 23 36 28 25 32 4 27Z M13 14 25 17 34 14 34 20 25 23 13 20Z'],
      [sun,'M4 22 12 19 24 22 34 20 36 22 25 26Z M13 13 23 10 34 12 25 16Z'],
      [mid,'M4 24 22 27 24 31 4 27Z M14 15 22 17 24 21 14 19Z'],
      [shadow,'M25 27 36 23 36 28 25 32Z M25 17 34 14 34 19 25 22Z']
    ]
  },
  UNCLASSIFIED:{
    label:'Imported area',
    outline:'M4 10 15 5 25 10 34 7V31L25 35 15 30 4 35Z',
    planes:[
      ['#fcf1d2','M5 11 14 7V29L5 33Z M26 11 33 8V30L26 33Z'],
      ['#7aa7a1','M16 7 24 11V33L16 29Z'],
      ['#396d68','M5 24 14 16V22L5 30Z M16 16 24 21V27L16 22Z M26 21 33 15V21L26 27Z']
    ]
  }
} as const satisfies Record<LeadArtwork,Face>
export const leadKeys=Object.keys(leadArt) as LeadArtwork[]
export function isLeadArtwork(value:string):value is LeadArtwork{
  return Object.hasOwn(leadArt,value)
}
export function leadKey(target?:string|null,areaType?:string|null):LeadArtwork{
  if(areaType!=null){
    switch(areaType){
      case 'COMPLEX_CLUSTER':case 'ROCKFALL_RECEIVING':case 'EXPOSED_BEDROCK':return areaType
      default:return 'UNCLASSIFIED'
    }
  }
  return target==='CLIFF'?'MACHINE_CLIFF':target==='BOULDER'?'MACHINE_BOULDER':'LEAD'
}
export function leadGroupKey(members:readonly string[],artwork:ReadonlyMap<string,LeadArtwork>):LeadArtwork{
  const face=members.length?artwork.get(members[0]!):undefined
  return face&&members.every(id=>artwork.get(id)===face)?face:'LEAD'
}

type Layer={d:string;fill:string;stroke?:string;strokeWidth?:number}
export function leadLayers(key:LeadArtwork,selected=false):Layer[]{
  const {outline:d,planes}=leadArt[key],generic=key==='LEAD'
  const fill=generic?leadPalette.fill:shadow
  const layers:Layer[]=[{d,fill,stroke:'white',strokeWidth:generic?5:6}]
  if(!generic)layers.push({d,fill,stroke:leadPalette.accent,strokeWidth:4})
  layers.push({d,fill,stroke:generic?leadPalette.edge:shadow,strokeWidth:generic?2.3:.9})
  for(const [color,path] of planes)layers.push({d:path,fill:color})
  if(selected)layers.push({d,fill:'none',stroke:'#102a43',strokeWidth:2})
  return layers
}
export function leadSvg(key:LeadArtwork){
  const paths=leadLayers(key).map(({d,fill,stroke,strokeWidth})=>
    `<path d="${d}" fill="${fill}"${stroke?` stroke="${stroke}" stroke-width="${strokeWidth}"`:''}/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40" stroke-linejoin="round">${paths}</svg>`
}
// Paint the same paths synchronously on first render, including group sprites
// which may be requested before the browser finishes decoding SVG images.
export function drawLead(c:CanvasRenderingContext2D,key:LeadArtwork,selected=false){
  c.save()
  const inset=20*(1-OPPORTUNITY_SCALE)
  c.translate(inset,inset)
  c.scale(OPPORTUNITY_SCALE,OPPORTUNITY_SCALE)
  c.lineJoin='round'
  for(const layer of leadLayers(key,selected)){
    const path=new Path2D(layer.d)
    if(layer.fill!=='none'){c.fillStyle=layer.fill;c.fill(path)}
    if(layer.stroke){c.lineWidth=layer.strokeWidth!;c.strokeStyle=layer.stroke;c.stroke(path)}
  }
  c.restore()
}
