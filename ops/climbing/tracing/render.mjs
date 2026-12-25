// Private proof bundle. This program has no provider key or publication authority.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { TopoPublicationV2Schema } from '../../../src/climbing/topo-publication.ts'
import { TOPO_RENDERER_VERSION, paintRoute, routeBottomAnchor, sampleRouteInk, routeLabelsSvg,
  activeRouteNumbers, placeRouteLabels, DEFAULT_ROUTE_COLOR } from '../../../src/climbing/topo-renderer.ts'

sharp.concurrency(1)
sharp.cache(false)
const root=process.argv[2]
const read=name=>readFileSync(join(root,name))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const {width,height,source,lines,revisionId,review}=JSON.parse(read('revision.json'))
assert.ok(width*height<=12000000 && lines.length>0 && lines.length<=256)
const base=read('base.png')
const {data,info}=await sharp(base).ensureAlpha().raw().toBuffer({resolveWithObject:true})
assert.deepEqual([info.width,info.height,info.channels],[width,height,4])
const output=Buffer.from(data)
const color=DEFAULT_ROUTE_COLOR
const strokes=lines.map((l,i)=>{
  const mask=read(i+'.mask')
  assert.equal(mask.length,width*height)
  const start=routeBottomAnchor(mask,width,height)
  assert.ok(start && Math.hypot(start[0]-l.points[0][0],start[1]-l.points[0][1])<=8)
  paintRoute(output,mask,width,height,color)
  return {...l,lineId:l.climbId,stableCode:l.printed,start,index:i,ink:sampleRouteInk(mask,width,height)}
})
const ordered=activeRouteNumbers(strokes,source.climbs.map(c=>c.id))
const labels=ordered.map(({line,number})=>({number,anchor:line.start,ink:line.ink,color}))
const raw={width,height,channels:4}
const overlay=await sharp(routeLabelsSvg(labels,width,height)).ensureAlpha().raw().toBuffer()
const image=await sharp(output,{raw}).composite([{input:overlay,raw}]).jpeg({quality:98,chromaSubsampling:'4:4:4'}).toBuffer()
const decoded=await sharp(image).ensureAlpha().raw().toBuffer()
const placements=placeRouteLabels(labels,width,height)
const routes=ordered.map(({line,number},i)=>{
  const mask=read(line.index+'.mask')
  assert.equal(line.style,'source-dashes')
  for(let j=1;j<line.points.length-1;j+=2){
    const [x,y]=line.points[j].map((v,c)=>Math.round((v+line.points[j+1][c])/2))
    const offset=4*(y*width+x)
    assert.ok(color.every((_,c)=>Math.abs(decoded[offset+c]-data[offset+c])<24),'gap painted over')
  }
  let inkPixels=0,expected=0,glyph=0
  const {x,y,size}=placements[i]
  for(let p=0;p<mask.length;p++){
    const k=4*p
    const painted=color.every((v,c)=>Math.abs(decoded[k+c]-v)<24)
    if(mask[p]===255){expected++;if(painted)inkPixels++}
    if(overlay[k+3]>160 && mask[p]===0 && p%width>=x-2 &&
       p%width<=x+size*String(number).length && Math.floor(p/width)>=y-size-2 &&
       Math.floor(p/width)<=y+2 && !color.every((v,c)=>Math.abs(decoded[k+c]-output[k+c])<26))glyph++
  }
  assert.ok(inkPixels>20 && inkPixels>=expected*.95 && glyph>10,'line or numeral not visible')
  return {climbId:line.lineId,kind:line.kind,number,start:line.start,inkPixels,labelDrawn:true,
    color:'#'+Buffer.from(color).toString('hex')}
})
const evidence={revisionId,review,renderer:TOPO_RENDERER_VERSION,originalSha256:source.photo,
  photoSha256:sha(base),imageSha256:sha(image),routes}
const candidate=TopoPublicationV2Schema.parse({contract:'rocksuite.topo-publication.v2',
  renderer:evidence.renderer,revisionId,viewId:source.asset,originalSha256:evidence.originalSha256,
  photoSha256:evidence.photoSha256,imageSha256:evidence.imageSha256,preparationEvidenceId:sha(read('removed.png')),
  verificationEvidenceId:sha(JSON.stringify(evidence)),expectedClimbIds:source.climbs.map(c=>c.id),routes})
writeFileSync(join(root,'render.jpg'),image)
writeFileSync(join(root,'inspection.json'),JSON.stringify({state:'awaiting-provider',candidate,evidence}))
console.log(candidate.imageSha256,routes.map(r=>r.inkPixels))
