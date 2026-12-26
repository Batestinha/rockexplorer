import {drawDisciplineRing, mixTotal, type DisciplineMix} from './discipline-mix.js'
import {MARKER_IMAGE_PIXELS,MARKER_IMAGE_SCALE} from './place-artwork.js'

// Keep the complete arc clear of stage and gear, even for one-step shares.
export const mixRing={radius:16.8,width:4,innerScale:.73} as const
export function withMix(image:ImageData,steps:DisciplineMix):ImageData {
  if(!mixTotal(steps))return image
  const side=MARKER_IMAGE_PIXELS
  const source=document.createElement('canvas'),out=document.createElement('canvas')
  out.width=out.height=source.width=source.height=side
  source.getContext('2d')!.putImageData(image,0,0)
  const c=out.getContext('2d')!
  c.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE)
  const width=40*mixRing.innerScale
  c.drawImage(source,20-width/2,20-width/2,width,width)
  c.beginPath();c.arc(20,20,mixRing.radius,0,Math.PI*2)
  c.strokeStyle='#253849';c.lineWidth=mixRing.width+1.9;c.stroke()
  c.strokeStyle='white';c.lineWidth=mixRing.width+1.2;c.stroke()
  drawDisciplineRing(c,20,20,mixRing.radius,mixRing.width,steps)
  return c.getImageData(0,0,side,side)
}
